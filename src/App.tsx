import { useMemo, useState } from 'react'
import './App.css'
import { convertTextToClash } from './converter'

/**
 * 示例输入：用鸟妖（Harpy）作为 5etools JSON 样例。
 * 方便初学者直接点击“填充示例”快速体验转换效果。
 */
const SAMPLE_MONSTER = `{
  "name": "鸟妖",
  "ENG_name": "Harpy",
  "source": "PSX",
  "page": 36,
  "size": ["M"],
  "type": "monstrosity",
  "alignment": ["C", "E"],
  "ac": [11],
  "hp": { "average": 38, "formula": "7d8 + 7" },
  "speed": { "walk": 20, "fly": 40 },
  "str": 12, "dex": 13, "con": 12, "int": 7, "wis": 10, "cha": 13,
  "save": { "str": "+3", "con": "+4" },
  "skill": { "perception": "+2" },
  "senses": ["darkvision 60 ft."],
  "passive": 10,
  "languages": ["通用语"],
  "cr": "1",
  "action": [
    {
      "name": "多重攻击",
      "entries": ["{@atk mw} 命中{@hit 3}，触及5尺，单一目标。{@h}6 ({@damage 2d4 + 1})点挥砍伤害。"]
    }
  ],
  "trait": [
    {
      "name": "诱惑之歌",
      "entries": ["{@dc 11} 感知豁免，否则会被{@condition charmed}直到乐曲结束。"]
    }
  ]
}`

/**
 * 页面组件：提供左右两栏粘贴与转换的最小工具。
 * 左侧输入 5etools JSON，右侧得到 Clash StatBlock JSON。
 */
function App() {
  const [inputText, setInputText] = useState('')
  const [outputText, setOutputText] = useState('')
  const [error, setError] = useState('')
  const [compact, setCompact] = useState(false)

  /** 执行核心转换：解析 JSON -> 调用转换器 -> 重新序列化。 */
  const handleConvert = () => {
    try {
      const result = convertTextToClash(inputText)
      const space = compact ? 0 : 2
      setOutputText(JSON.stringify(result.length === 1 ? result[0] : result, null, space))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : '解析失败，请检查 JSON 是否完整')
      setOutputText('')
    }
  }

  /** 一键复制右侧输出，方便贴回 Clash。 */
  const handleCopy = async () => {
    if (!outputText) return
    await navigator.clipboard.writeText(outputText)
  }

  /** 填充示例，便于直接试用。 */
  const fillSample = () => {
    setInputText(SAMPLE_MONSTER)
    setOutputText('')
    setError('')
  }

  /** 清空两侧，恢复空白状态。 */
  const clearAll = () => {
    setInputText('')
    setOutputText('')
    setError('')
  }

  /** 右上角的实时提示：当前模式（紧凑/缩进）与状态。 */
  const statusHint = useMemo(() => {
    if (error) return '转换失败，请检查输入格式'
    if (outputText) return compact ? '已输出（紧凑模式）' : '已输出（缩进模式）'
    return '等待粘贴 5etools JSON'
  }, [error, outputText, compact])

  return (
    <div className="page">
      <header className="hero">
        <div className="hero__title">
          <p className="eyebrow">5etools → Clash</p>
          <h1>一键把怪物卡片转成 Clash JSON</h1>
          <p className="lede">
            粘贴 5etools 怪物 JSON，点一下转换，右侧立即生成 Clash StatBlock。命中与伤害自动换成可点击骰子，保留全部中文描述。
          </p>
        </div>
        <div className="hero__actions">
          <button className="btn primary" onClick={handleConvert}>
            立即转换
          </button>
          <button className="btn ghost" onClick={fillSample}>
            填充示例
          </button>
        </div>
        <div className="status-chip">{statusHint}</div>
      </header>

      <section className="panes">
        <div className="pane">
          <div className="pane__header">
            <div>
              <p className="pane__eyebrow">输入</p>
              <h2>5etools 怪物 JSON</h2>
            </div>
            <div className="pane__buttons">
              <button className="btn ghost" onClick={clearAll}>
                清空
              </button>
              <label className="toggle">
                <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} />
                <span>紧凑输出</span>
              </label>
            </div>
          </div>
          <textarea
            className="editor"
            placeholder="在此粘贴 5etools 的怪物 JSON（可单个对象或数组）"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
          />
          <p className="help-text">支持数组批量转换；未知标签会自动去壳保留文字，不会报错。</p>
        </div>

        <div className="pane">
          <div className="pane__header">
            <div>
              <p className="pane__eyebrow">输出</p>
              <h2>Clash StatBlock</h2>
            </div>
            <div className="pane__buttons">
              <button className="btn ghost" onClick={handleCopy} disabled={!outputText}>
                复制结果
              </button>
            </div>
          </div>
          <textarea className="editor" readOnly placeholder="转换结果会出现在这里" value={outputText} />
          {error ? <p className="error-text">⚠️ {error}</p> : <p className="help-text">可直接粘贴到 Clash 导入。</p>}
        </div>
      </section>
    </div>
  )
}

export default App
