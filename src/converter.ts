/**
 * 5etools 怪物数据 -> Clash StatBlock 转换器核心逻辑。
 *
 * 设计目标：
 * 1. 提供纯函数式转换，方便前端直接调用；
 * 2. 处理 5etools 常见字段结构（字符串 / 数组 / 对象的混搭）；
 * 3. 宽容解析：未知标签与字段也不会报错，保证至少可读；
 * 4. 尽量把 {@hit}/{@damage} 等标签转成 Clash 可点击的骰子语法；
 * 5. 为阵营（alignment）与生物种类（creature type）建立“权威名词表”，输出中文友好文本。
 */

// ----------- 类型声明（简化版）-----------
// 这里不强约束 5e 数据的形态，仅做最小字段提示，避免影响宽容解析。
export interface FiveEMonster {
  name?: string
  ENG_name?: string
  source?: string
  page?: number
  size?: string | string[]
  type?: string | { type: string; tags?: string[] }
  alignment?: string | string[]
  ac?: number | Array<number | { ac: number }>
  hp?: { average?: number; formula?: string }
  speed?: Record<string, number>
  initiative?: { bonus?: number; proficiency?: number }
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
  bonus?: Array<FiveEAction>
  trait?: Array<FiveEAction>
  reaction?: Array<FiveEAction>
  legendary?: Array<FiveEAction>
  spellcasting?: Array<FiveESpellcasting>
  innateSpellcasting?: Array<FiveESpellcasting>
}

// ----------- 权威名词表：阵营与生物种类 -----------

/**
 * 阵营轴向英文映射表：L/N/C、G/N/E、特殊值 U(无阵营)/A(任何阵营)。
 * 说明：5etools 怪物的 alignment 通常是字母数组，例如 ["L","G"]；
 * 本表用来把轴向字母转换为标准英文单词，再配合中文表组成完整译名。
 */
const ALIGN_CODE_TO_EN: Record<string, string> = {
  L: 'Lawful',
  N: 'Neutral',
  C: 'Chaotic',
  G: 'Good',
  E: 'Evil',
  U: 'Unaligned',
  A: 'Any alignment',
}

/**
 * 阵营英文 -> 中文映射表：采用 5e 中文圈主流译名，便于玩家直观理解。
 * Neutral 单独给“绝对中立”以区别守序/混乱轴上的中立。
 */
const ALIGN_EN_TO_ZH: Record<string, string> = {
  Lawful: '守序',
  Neutral: '绝对中立',
  Chaotic: '混乱',
  Good: '善良',
  Evil: '邪恶',
  'Unaligned': '无阵营',
  'Any alignment': '任何阵营',
}

/**
 * 14 类官方生物种类英文 -> 中文映射表；
 * 译名取自 5e 中文资料的常用翻译，保证查卡时不会出现生僻词。
 */
const CREATURE_TYPE_EN_TO_ZH: Record<string, string> = {
  aberration: '异怪',
  beast: '野兽',
  celestial: '天界生物',
  construct: '构装生物',
  dragon: '龙类',
  elemental: '元素生物',
  fey: '精类',
  fiend: '邪魔',
  giant: '巨人',
  humanoid: '类人生物',
  monstrosity: '怪兽',
  ooze: '泥怪',
  plant: '植物',
  undead: '不死生物',
}

/**
 * 常见子标签翻译表：用于 type.tags，例如 humanoid 的种族标签、fiend 的子类。
 * 体量可随遇到的新标签逐步扩充；未命中时会保留英文以保证信息完整。
 */
const CREATURE_TAG_EN_TO_ZH: Record<string, string> = {
  human: '人类',
  elf: '精灵',
  dwarf: '矮人',
  halfling: '半身人',
  gnome: '侏儒',
  orc: '兽人',
  goblinoid: '地精类',
  tiefling: '提夫林',
  dragonborn: '龙裔',
  demon: '恶魔',
  devil: '魔鬼',
  yugoloth: '尤戈罗斯',
  undead: '不死族',
  giant: '巨人族',
  kobold: '狗头人',
  lizardfolk: '蜥蜴人',
  aarakocra: '阿拉科克拉',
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

export interface FiveESpellcasting {
  name?: string
  headerEntries?: Array<string | FiveEEntry>
  footerEntries?: Array<string | FiveEEntry>
  ability?: string
  spells?: Record<string, { spells: string[]; slots?: number }>
  daily?: Record<string, string[]>
  will?: string[]
  rest?: Array<{ rest: string; spells: string[] }>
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
/**
 * 解析 5etools 的 alignment 字段：接受字符串或字母数组，输出中英文组合。
 * - 输入例子：["L","G"]、["N"]、"Chaotic Evil"；
 * - 优先识别字母编码，其次尝试从英文单词首字母提取编码，最后兜底返回原文；
 * - 返回对象同时给出英文与中文，便于以后需要英文原文时复用。
 */
const mapAlignment = (
  value?: string | string[],
): { zh: string; en: string; raw: string } => {
  const raw = Array.isArray(value) ? value.join(',') : value ?? ''

  // 1) 先把输入规范成大写编码数组；如果是英文句子则从首字母推导。
  const normalize = (): string[] => {
    // 字母数组：直接转成大写，保持顺序
    if (Array.isArray(value)) return value.map((v) => v.toString().trim().toUpperCase())
    // 英文字符串：提取每个单词首字母（如 "Lawful Good" -> ["L","G"]）
    if (typeof value === 'string' && value.trim()) {
      const letters = value
        .replace(/[^a-z]/gi, ' ')
        .trim()
        .split(/\s+/)
        .map((w) => w[0]?.toUpperCase())
        .filter(Boolean)
      if (letters.length) return letters
    }
    return []
  }

  const codes = normalize()

  // 2) 特殊值先返回（U/A/N 单轴）。
  if (codes.length === 1) {
    const code = codes[0]
    const en = ALIGN_CODE_TO_EN[code]
    if (en) {
      const zh = ALIGN_EN_TO_ZH[en] ?? en
      return { zh, en, raw }
    }
  }

  // 3) 标准两轴组合：秩序轴(L/N/C) + 善恶轴(G/N/E)。
  if (codes.length >= 2) {
    const [axis1, axis2] = codes // 仅取前两位，5e 阵营固定两轴
    const enWords = [ALIGN_CODE_TO_EN[axis1], ALIGN_CODE_TO_EN[axis2]].filter(Boolean) as string[]
    if (enWords.length === 2) {
      const zhWords = enWords.map((w) => ALIGN_EN_TO_ZH[w] ?? w)
      return { zh: zhWords.join(''), en: enWords.join(' '), raw }
    }
  }

  // 4) 单轴 N 但用户只给了 N/G/E 之一的情况。
  if (codes.length === 1 && codes[0] === 'N') {
    return { zh: ALIGN_EN_TO_ZH.Neutral, en: ALIGN_CODE_TO_EN.N, raw }
  }

  // 5) 兜底：原样返回，避免信息丢失。
  const fallback = typeof value === 'string' ? value : raw
  return { zh: fallback, en: fallback, raw }
}

/**
 * 将生物种类 type + tags 翻译为中文，未匹配到的标签保持英文并括号补充。
 * 返回中英文，方便后续需要保留原文时使用。
 */
const mapCreatureType = (
  typeField?: string | { type: string; tags?: string[] },
): { zh: string; en: string; tagsZh: string } => {
  const type = typeof typeField === 'string' ? typeField : typeField?.type ?? '' // 主类
  const tags = ensureArray((typeField as { tags?: string[] })?.tags) // 子标签（种族/子类）

  const typeKey = typeof type === 'string' ? type.toLowerCase() : '' // 标准化为小写以匹配表项
  const typeZh = CREATURE_TYPE_EN_TO_ZH[typeKey] ?? type // 未命中则保留英文

  const tagsZhList = tags.map((tag) => {
    const key = typeof tag === 'string' ? tag.toLowerCase() : '' // 同样转小写
    return CREATURE_TAG_EN_TO_ZH[key] ?? tag // 未知标签保留英文，避免信息缺失
  })
  const tagsZh = tagsZhList.length ? tagsZhList.join('、') : ''

  const zh = tagsZh ? `${typeZh}（${tagsZh}）` : typeZh
  const en = tags.length ? `${type} (${tags.join(', ')})` : type
  return { zh, en, tagsZh }
}

// ----------- 标签转换：{@xxx ...} -> Clash 可读文本 -----------

/**
 * 将 5etools 的标签串替换为 Clash 能识别的文本/骰子语法。
 * 规则：
 * - {@atk mw} / {@atk rw} / {@atk mw,rw} -> 近战/远程武器攻击前缀；
 * - {@hit N} -> +N（Clash 会自动视为 1d20+N）；
 * - {@damage XdY + Z} -> (XdY + Z)（Clash 识别为伤害骰）；
 * - {@dc N} -> 豁免 DC N；
 * - {@condition grappled} -> 去壳保留文字（只取管道前的首字段）；
 * - {@recharge 5} -> （充能 5-6）或自定义；{@recharge} 默认 5-6；
 * - {@actSave con}/{@actSaveFail}/{@actSaveSuccess} -> 豁免提示文本；
 * - 其他 {@xxx text} -> 去壳保留 text，保证可读。
 */
export const convertTagsToClash = (text: string): string => {
  let result = text

  // 攻击标签（兼容 {@atk} 与 5etools 的 {@atkr} 变体）
  result = result.replace(/\{@atkr?\s+([^}]+)}/gi, (_, grp: string) => {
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

  // 充能标签
  result = result.replace(/\{@recharge\s*([0-9\-–]*)}/gi, (_, grp: string) => {
    const val = grp.trim()
    return val ? `（充能 ${val}）` : '（充能 5-6）'
  })

  // 主动豁免提示
  result = result.replace(/\{@actSave\s+([a-z]+)}/gi, (_, stat: string) => {
    const map: Record<string, string> = {
      str: '力量豁免',
      dex: '敏捷豁免',
      con: '体质豁免',
      int: '智力豁免',
      wis: '感知豁免',
      cha: '魅力豁免',
    }
    return map[stat.toLowerCase()] ?? `${stat.toUpperCase()} 豁免`
  })

  // 豁免结果提示
  result = result.replace(/\{@actSaveFail}/gi, '豁免失败：')
  result = result.replace(/\{@actSaveSuccess}/gi, '豁免成功：')

  // 状态等：直接保留内部文字
  result = result.replace(/\{@condition ([^}]+)}/gi, (_, grp: string) => grp.split('|')[0].trim())

  // 可选规则/掩护/状态类标签：只保留首字段
  result = result.replace(/\{@variantrule ([^}|]+)[^}]*}/gi, '$1')
  result = result.replace(/\{@status ([^}|]+)[^}]*}/gi, '$1')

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
  specialAbilities?: Array<{ name: string; desc: string }>
  legendaryActions?: Array<{ name: string; desc: string }>
  legendaryDescription?: string
  reactions?: Array<{ name: string; desc: string }>
  bonusActions?: Array<{ name: string; desc: string }>
  spellActions?: Array<{ name: string; desc: string }>
  spellList?: string[]
}

/**
 * 将单个 5etools 怪物对象转换为 Clash StatBlock。
 */
export const convertOne = (monster: FiveEMonster): ClashStatBlock => {
  const name = monster.name || monster.ENG_name || '未命名生物'
  const sizeRaw = ensureArray(monster.size)[0]
  const size = typeof sizeRaw === 'string' ? sizeRaw : (sizeRaw as string)

  // 统一翻译生物种类：主类 + tags，方便 Clash 显示中文。
  const creatureType = mapCreatureType(monster.type)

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

  // 先默认用 DEX 调整值算先攻，若 5etools 提供 initiative.bonus 则覆盖
  const initDefault = abilityMod(dex)
  const initiativeOverride = monster.initiative?.bonus
  const initiative = Number.isFinite(initiativeOverride) ? initiativeOverride! : initDefault

  // 阵营翻译：给 Clash 主要展示中文，同时保留英文字符串写入描述供查验。
  const alignmentText = mapAlignment(monster.alignment)

  // 传奇动作卡片、反应、特性、奖励动作
  const specialAbilities = ensureArray(monster.trait).map((item) => ({
    name: item.name || item.ENG_name || '未命名特性',
    desc: convertTagsToClash(flattenEntries(item.entries)),
  }))

  const legendaryActions = ensureArray(monster.legendary).map((item) => ({
    name: item.name || item.ENG_name || '未命名传奇动作',
    desc: convertTagsToClash(flattenEntries(item.entries)),
  }))

  const reactions = ensureArray(monster.reaction).map((item) => ({
    name: item.name || item.ENG_name || '未命名反应',
    desc: convertTagsToClash(flattenEntries(item.entries)),
  }))

  const bonusActions = ensureArray(monster.bonus).map((item) => ({
    name: item.name || item.ENG_name || '未命名额外动作',
    desc: convertTagsToClash(flattenEntries(item.entries)),
  }))

  // 施法块：将 spellcasting / innateSpellcasting 都摊平成 spellActions
  const collectSpellActions = (blocks?: Array<FiveESpellcasting>) => {
    const actions: Array<{ name: string; desc: string }> = []
    const spellNames: string[] = []

    ensureArray(blocks).forEach((sc) => {
      const header = flattenEntries(sc.headerEntries)
      if (header) {
        actions.push({ name: sc.name || '施法', desc: convertTagsToClash(header) })
      }

      // 环位施法：sc.spells 的键为环位数字（"0" 为戏法）
      if (sc.spells) {
        Object.entries(sc.spells).forEach(([level, info]) => {
          const levelLabel = level === '0' ? '0 环戏法' : `${level} 环`
          const line = `${levelLabel}${info.slots ? `（${info.slots} 环位）` : ''}：${info.spells.join('，')}`
          actions.push({ name: levelLabel, desc: line })
          spellNames.push(...info.spells)
        })
      }

      // 每日次数型
      if (sc.daily) {
        Object.entries(sc.daily).forEach(([freq, spells]) => {
          const line = `${freq}：${spells.join('，')}`
          actions.push({ name: `${freq} / 日`, desc: line })
          spellNames.push(...spells)
        })
      }

      // 任意施展（at will）
      if (sc.will && sc.will.length) {
        actions.push({ name: '随意施展', desc: sc.will.join('，') })
        spellNames.push(...sc.will)
      }

      // 休息后可用
      if (sc.rest) {
        sc.rest.forEach((r) => {
          const line = `${r.rest} 恢复：${r.spells.join('，')}`
          actions.push({ name: `${r.rest} 恢复`, desc: line })
          spellNames.push(...r.spells)
        })
      }

      const footer = flattenEntries(sc.footerEntries)
      if (footer) {
        actions.push({ name: `${sc.name || '施法'}补充`, desc: convertTagsToClash(footer) })
      }
    })

    return { actions, spellNames }
  }

  const { actions: spellActionsBlocks, spellNames: spellNamesA } = collectSpellActions(monster.spellcasting)
  const { actions: innateActionsBlocks, spellNames: spellNamesB } = collectSpellActions(monster.innateSpellcasting)
  const spellActions = [...spellActionsBlocks, ...innateActionsBlocks]
  const spellList = Array.from(new Set([...spellNamesA, ...spellNamesB]))

  const legendaryDescription =
    legendaryActions.length > 0
      ? '传奇动作：可在其他生物回合结束时使用，每回合最多 3 次（除非条目另有说明）。'
      : ''

  // 额外描述字段：来源 + 生物种类 + 阵营，全部写成中文并在括号保留英文原文。
  const unitDescParts: string[] = []
  if (monster.page) unitDescParts.push(`来源：${monster.source ?? '未知来源'} p.${monster.page}`)
  else if (monster.source) unitDescParts.push(`来源：${monster.source}`)

  const typeDesc = creatureType.zh
  const typeExtra = creatureType.en && creatureType.en !== creatureType.zh ? `（${creatureType.en}）` : ''
  unitDescParts.push(`生物种类：${typeDesc}${typeExtra}`)

  const alignExtra = alignmentText.en && alignmentText.en !== alignmentText.zh ? `（${alignmentText.en}）` : ''
  unitDescParts.push(`阵营：${alignmentText.zh}${alignExtra}`)

  const unitDesc = unitDescParts.join('；')

  return {
    id: '',
    tokenId: '',
    dataSlug: monster.source ?? '',
    favorite: false,
    unitName: name,
    unitDesc,
    unitType: creatureType.zh,
    unitSize: mapSize(size),
    initiative,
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
    alignment: alignmentText.zh,
    speedWalk: (monster.speed ?? {}).walk ?? 0,
    speedFly: (monster.speed ?? {}).fly ?? 0,
    speedClimb: (monster.speed ?? {}).climb ?? 0,
    speedBurrow: (monster.speed ?? {}).burrow ?? 0,
    speedSwim: (monster.speed ?? {}).swim ?? 0,
    standardActions,
    // 兼容旧方案：保留汇总文本便于查阅原文
    bonusActionsLegendaryDescription: extraText,
    legendaryActionsSpecialAbilitiesSpellActionsReactionsSpellList: [],
    specialAbilities,
    legendaryActions,
    legendaryDescription,
    reactions,
    bonusActions,
    spellActions,
    spellList,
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
