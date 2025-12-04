/**
 * 5etools 怪物数据 -> Clash StatBlock 转换器核心逻辑。
 *
 * 设计目标：
 * 1. 提供纯函数式转换，方便前端直接调用；
 * 2. 处理 5etools 常见字段结构（字符串 / 数组 / 对象的混搭）；
 * 3. 宽容解析：未知标签与字段也不会报错，保证至少可读；
 * 4. 尽量把 {@hit}/{@damage} 等标签转成 Clash 可点击的骰子语法。
 */

// ----------- 类型声明（简化版）-----------
// 这里不强约束 5e 数据的形态，仅做最小字段提示，避免影响宽容解析。
export interface FiveEMonster {
  name?: string
  ENG_name?: string
  source?: string
  page?: number
  size?: string | string[]
  type?: string | { type: string }
  alignment?: string | string[]
  ac?: number | Array<number | { ac: number }>
  hp?: { average?: number; formula?: string }
  speed?: Record<string, number>
  str?: number; dex?: number; con?: number; int?: number; wis?: number; cha?: number
  save?: Record<string, string | number>
  skill?: Record<string, string | number>
  senses?: string[]
  passive?: number
  languages?: string | string[]
  cr?: string
  vulnerable?: string[]
  resist?: string[]
  immune?: Array<string | { special: string }>
  conditionImmune?: string[]
  action?: Array<FiveEAction>
  trait?: Array<FiveEAction>
  reaction?: Array<FiveEAction>
  legendary?: Array<FiveEAction>
}

export interface FiveEAction {
  name?: string
  ENG_name?: string
  entries?: Array<string | FiveEEntry>
}

export interface FiveEEntry {
  type?: string
  name?: string
  entries?: Array<string | FiveEEntry>
  items?: Array<string | FiveEEntry>
}

// ----------- 基础工具函数 -----------

/** 将形如 "+3" / "3" / 3 的值解析成数字，无法解析时返回 0。 */
const parseSignedNumber = (value: unknown): number => {
  if (typeof value === 'number') return value
  if (typeof value === 'string') {
    const parsed = Number(value.replace(/^\s*\+/, '').trim())
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

/** 计算 D&D 属性修正值：floor((score - 10) / 2)。 */
const abilityMod = (score?: number): number => {
  if (!Number.isFinite(score)) return 0
  return Math.floor(((score ?? 10) - 10) / 2)
}

/** 将数字格式化为带符号的字符串，如 3 -> "+3"，-1 -> "-1"。 */
const formatSigned = (value: number): string => (value >= 0 ? `+${value}` : `${value}`)

/** 将数组或单值统一成数组，便于遍历。 */
const ensureArray = <T>(value: T | T[] | undefined | null): T[] => {
  if (Array.isArray(value)) return value
  if (value === undefined || value === null) return []
  return [value]
}

/** 将字符串数组按中文顿号连接，空数组返回空串。 */
const joinWith = (arr: string[], separator = '，'): string => (arr.length ? arr.join(separator) : '')

/** 将 size 的单字母转换为中文体型词。未知值原样返回。 */
const mapSize = (raw?: string): string => {
  const map: Record<string, string> = {
    T: '微型',
    S: '小型',
    M: '中型',
    L: '大型',
    H: '超大型',
    G: '超巨型',
  }
  if (!raw) return ''
  return map[raw] ?? raw
}

/** 将常见技能英文名翻译为中文；遇到未知键保留原文。 */
const mapSkillName = (name: string): string => {
  const table: Record<string, string> = {
    athletics: '运动',
    acrobatics: '体操',
    stealth: '隐匿',
    perception: '察觉',
    survival: '生存',
    investigation: '调查',
    insight: '洞悉',
    intimidation: '威吓',
    deception: '欺诈',
    persuasion: '游说',
    performance: '表演',
    history: '历史',
    arcana: '奥术',
    nature: '自然',
    religion: '宗教',
    medicine: '医疗',
    'animal handling': '驯养',
    'sleight of hand': '巧手',
  }
  const key = name.toLowerCase()
  return table[key] ?? name
}

/** 阵营代码转中文，未知则直接回传原文本。 */
const mapAlignment = (value?: string | string[]): string => {
  const key = Array.isArray(value) ? value.join(',') : value ?? ''
  const table: Record<string, string> = {
    'L,G': '守序 善良',
    'N,G': '中立 善良',
    G: '中立 善良',
    'C,G': '混乱 善良',
    'L,N': '守序 中立',
    L: '守序 中立',
    N: '绝对 中立',
    'C,N': '混乱 中立',
    C: '混乱 中立',
    'L,E': '守序 邪恶',
    'N,E': '中立 邪恶',
    'C,E': '混乱 邪恶',
    U: '无阵营',
  }
  return table[key] ?? (typeof value === 'string' ? value : key)
}

// ----------- 标签转换：{@xxx ...} -> Clash 可读文本 -----------

/**
 * 将 5etools 的标签串替换为 Clash 能识别的文本/骰子语法。
 * 规则：
 * - {@atk mw} / {@atk rw} / {@atk mw,rw} -> 近战/远程武器攻击前缀；
 * - {@hit N} -> +N（Clash 会自动视为 1d20+N）；
 * - {@damage XdY + Z} -> (XdY + Z)（Clash 识别为伤害骰）；
 * - {@dc N} -> 豁免 DC N；
 * - {@condition grappled} -> 去壳保留文字；
 * - 其他 {@xxx text} -> 去壳保留 text，保证可读。
 */
export const convertTagsToClash = (text: string): string => {
  let result = text

  // 攻击标签
  result = result.replace(/\{@atk ([^}]+)}/gi, (_, grp: string) => {
    const tag = grp.toLowerCase()
    if (tag.includes('mw') && tag.includes('rw')) return '近战或远程武器攻击：'
    if (tag.includes('mw')) return '近战武器攻击：'
    if (tag.includes('rw')) return '远程武器攻击：'
    return '攻击：'
  })

  // 命中加值
  result = result.replace(/\{@hit ([^}]+)}/gi, (_, grp: string) => {
    const num = parseSignedNumber(grp)
    return formatSigned(num)
  })

  // 伤害骰
  result = result.replace(/\{@damage ([^}]+)}/gi, (_, grp: string) => `(${grp.trim()})`)

  // 豁免 DC
  result = result.replace(/\{@dc ([^}]+)}/gi, (_, grp: string) => `豁免 DC ${grp.trim()}`)

  // 状态等：直接保留内部文字
  result = result.replace(/\{@condition ([^}]+)}/gi, (_, grp: string) => grp.trim())

  // 兜底：任何 {@xxx content} -> content
  result = result.replace(/\{@[^}\s]+ ([^}]+)}/g, '$1')

  // 对于无内容的标签（例如 {@h}），直接去掉外壳避免残留。
  result = result.replace(/\{@[^}]+}/g, '')

  // 去除多余空白
  return result.replace(/\s+/g, ' ').trim()
}

// ----------- entries 展平 -----------

/**
 * 将 5etools 中的 entries（可能嵌套 list/table）拍平成可读文本。
 * 这里采用最简单的“换行 + 顿号”策略，重点是保证顺序与内容完整。
 */
export const flattenEntries = (entries?: Array<string | FiveEEntry>): string => {
  if (!entries) return ''

  const walk = (node: string | FiveEEntry): string => {
    if (typeof node === 'string') return node

    const inner = node.entries ?? node.items
    if (inner && inner.length) {
      const joined = inner.map(walk).filter(Boolean).join(node.type === 'list' ? '；' : '\n')
      return node.name ? `${node.name}：${joined}` : joined
    }
    return ''
  }

  return entries.map(walk).filter(Boolean).join('\n')
}

// ----------- 主转换函数 -----------

export interface ClashStatBlock {
  id: string
  tokenId: string
  dataSlug: string
  favorite: boolean
  unitName: string
  unitDesc: string
  unitType: string
  unitSize: string
  initiative: number
  currentHP: number
  maxHP: number
  hitDice: string
  armorClass: number
  strScore: number
  dexScore: number
  conScore: number
  intScore: number
  wisScore: number
  chaScore: number
  strSave: number
  dexSave: number
  conSave: number
  intSave: number
  wisSave: number
  chaSave: number
  damageVulnerabilities: string
  damageResistances: string
  damageImmunities: string
  conditionImmunities: string
  challengeRating: string
  experiencePoints: number
  senses: string
  skills: string
  languages: string
  alignment: string
  speedWalk: number
  speedFly: number
  speedClimb: number
  speedBurrow: number
  speedSwim: number
  standardActions: Array<{ name: string; desc: string }>
  bonusActionsLegendaryDescription?: string
  legendaryActionsSpecialAbilitiesSpellActionsReactionsSpellList?: Array<unknown>
}

/**
 * 将单个 5etools 怪物对象转换为 Clash StatBlock。
 */
export const convertOne = (monster: FiveEMonster): ClashStatBlock => {
  const name = monster.name || monster.ENG_name || '未命名生物'
  const sizeRaw = ensureArray(monster.size)[0]
  const size = typeof sizeRaw === 'string' ? sizeRaw : (sizeRaw as string)
  const type = typeof monster.type === 'string' ? monster.type : monster.type?.type ?? ''

  // AC 可能是数字或对象数组
  const acEntry = ensureArray(monster.ac)[0]
  const armorClass = typeof acEntry === 'number' ? acEntry : (acEntry as { ac?: number })?.ac ?? 10

  // HP
  const averageHP = monster.hp?.average ?? 0
  const formula = monster.hp?.formula ?? ''
  const maxHP = averageHP || 0

  // 六维
  const str = monster.str ?? 10
  const dex = monster.dex ?? 10
  const con = monster.con ?? 10
  const int = monster.int ?? 10
  const wis = monster.wis ?? 10
  const cha = monster.cha ?? 10

  // 豁免：优先用 save 字段，否则按属性修正算
  const save = monster.save ?? {}

  const getSave = (key: string, score: number): number => {
    const raw = save[key]
    if (raw !== undefined) return parseSignedNumber(raw)
    return abilityMod(score)
  }

  // 抵抗/免疫字段统一成文本
  const normalizeDamageField = (list?: Array<string | { special: string }>): string => {
    if (!list) return ''
    return list
      .map((item) => {
        if (typeof item === 'string') return item
        return item.special
      })
      .filter(Boolean)
      .join('；')
  }

  // 技能
  const skillsText = monster.skill
    ? Object.entries(monster.skill)
        .map(([k, v]) => `${mapSkillName(k)} ${formatSigned(parseSignedNumber(v))}`)
        .join('，')
    : ''

  // 感官
  const senses = ensureArray(monster.senses).map((s) => s.trim())
  const passive = monster.passive ?? 10
  const sensesText = [joinWith(senses, '，'), `被动感知 ${passive}`].filter(Boolean).join('；')

  // 语言
  const languagesText = Array.isArray(monster.languages)
    ? monster.languages.join('，')
    : monster.languages ?? ''

  // 动作 -> standardActions
  const standardActions = ensureArray(monster.action).map((act) => {
    const rawDesc = flattenEntries(act.entries)
    const desc = convertTagsToClash(rawDesc)
    return {
      name: act.name || act.ENG_name || '未命名动作',
      desc,
    }
  })

  // trait/reaction/legendary 先归档到 bonusActionsLegendaryDescription，保持信息不丢
  const extraSections = [
    { title: '特性', list: monster.trait },
    { title: '反应', list: monster.reaction },
    { title: '传奇', list: monster.legendary },
  ]

  const extraText = extraSections
    .map(({ title, list }) => {
      if (!list || !list.length) return ''
      const blocks = list.map((item) => {
        const desc = convertTagsToClash(flattenEntries(item.entries))
        return `${item.name || item.ENG_name || '未命名'}：${desc}`
      })
      return `${title}：\n${blocks.join('\n')}`
    })
    .filter(Boolean)
    .join('\n\n')

  return {
    id: '',
    tokenId: '',
    dataSlug: monster.source ?? '',
    favorite: false,
    unitName: name,
    unitDesc: monster.page ? `来源：${monster.source ?? '未知来源'} p.${monster.page}` : monster.source ?? '',
    unitType: type,
    unitSize: mapSize(size),
    initiative: abilityMod(dex),
    currentHP: maxHP,
    maxHP,
    hitDice: formula,
    armorClass,
    strScore: str,
    dexScore: dex,
    conScore: con,
    intScore: int,
    wisScore: wis,
    chaScore: cha,
    strSave: getSave('str', str),
    dexSave: getSave('dex', dex),
    conSave: getSave('con', con),
    intSave: getSave('int', int),
    wisSave: getSave('wis', wis),
    chaSave: getSave('cha', cha),
    damageVulnerabilities: joinWith(ensureArray(monster.vulnerable), '；'),
    damageResistances: joinWith(ensureArray(monster.resist), '；'),
    damageImmunities: normalizeDamageField(monster.immune),
    conditionImmunities: joinWith(ensureArray(monster.conditionImmune), '；'),
    challengeRating: monster.cr ?? '',
    experiencePoints: 0,
    senses: sensesText,
    skills: skillsText,
    languages: languagesText,
    alignment: mapAlignment(monster.alignment),
    speedWalk: (monster.speed ?? {}).walk ?? 0,
    speedFly: (monster.speed ?? {}).fly ?? 0,
    speedClimb: (monster.speed ?? {}).climb ?? 0,
    speedBurrow: (monster.speed ?? {}).burrow ?? 0,
    speedSwim: (monster.speed ?? {}).swim ?? 0,
    standardActions,
    bonusActionsLegendaryDescription: extraText,
    legendaryActionsSpecialAbilitiesSpellActionsReactionsSpellList: [],
  }
}

/**
 * 将输入字符串解析为 Clash StatBlock 数组。
 * - 输入可以是单个怪物对象，也可以是对象数组；
 * - 解析错误时抛出具体异常，便于前端展示友好提示。
 */
export const convertTextToClash = (jsonText: string): ClashStatBlock[] => {
  const parsed = JSON.parse(jsonText)
  const monsters: FiveEMonster[] = Array.isArray(parsed) ? parsed : [parsed]
  return monsters.map(convertOne)
}
