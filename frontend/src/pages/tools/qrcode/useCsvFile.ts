import { useState } from 'react'
import Papa from 'papaparse'

export interface CsvHeader {
  /** React key：表头名 + 出现序号（避免使用数组下标） */
  key: string
  label: string
  index: number
}

interface CsvFileState {
  file: File | null
  headers: CsvHeader[]
  rows: string[][]
  error: string
}

const EMPTY_STATE: CsvFileState = { file: null, headers: [], rows: [], error: '' }

/** CSV 导入：首行表头、单列也能解析，供批量生成使用。 */
export function useCsvFile() {
  const [state, setState] = useState<CsvFileState>(EMPTY_STATE)

  const reset = () => setState(EMPTY_STATE)

  const load = async (file: File) => {
    setState({ ...EMPTY_STATE, file })
    try {
      const parsed = Papa.parse<string[]>(await file.text(), { skipEmptyLines: true })
      // 单列 CSV 无法推断分隔符，Papa 会给出可忽略的提示（已按逗号解析）
      const fatalErrors = parsed.errors.filter(
        (item) => item.code !== 'UndetectableDelimiter',
      )
      if (fatalErrors.length > 0) {
        throw new Error(fatalErrors[0].message)
      }
      const rows = parsed.data.filter((row) =>
        row.some((cell) => String(cell ?? '').trim() !== ''),
      )
      if (rows.length < 2) {
        throw new Error('CSV 需要表头和至少一行数据')
      }
      const seen = new Map<string, number>()
      const headers = rows[0].map((cell, index) => {
        const label = String(cell ?? '').trim() || `列 ${index + 1}`
        const occurrence = (seen.get(label) ?? 0) + 1
        seen.set(label, occurrence)
        return { key: `${label}#${occurrence}`, label, index }
      })
      setState({ file, headers, rows: rows.slice(1), error: '' })
    } catch (err) {
      setState({
        ...EMPTY_STATE,
        error: err instanceof Error ? err.message : 'CSV 解析失败',
      })
    }
  }

  return { ...state, load, reset }
}
