import { useEffect, useRef, useState } from 'react'
import { Download, Images } from 'lucide-react'

import api from '@/api/axios'
import FileDropZone from '@/components/FileDropZone'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { composeLabeledQr, type ComposedQr } from './labeledQr'
import { useCsvFile } from './useCsvFile'

interface QrcodeResult {
  mime_type: string
  text: string
  base64: string
  data_uri: string
}

interface BatchJobError {
  reason: string
  count: number
}

interface BatchJobStatus {
  job_id: string
  status: 'running' | 'done' | 'failed'
  total: number
  processed: number
  failed: number
  errors: BatchJobError[]
  message?: string
}

const ERROR_LEVELS = [
  { value: 'L', label: 'L', detail: '约 7% 纠错' },
  { value: 'M', label: 'M', detail: '约 15% 纠错' },
  { value: 'Q', label: 'Q', detail: '约 25% 纠错' },
  { value: 'H', label: 'H', detail: '约 30% 纠错' },
] as const

const base64ToBlob = (base64: string, mimeType: string): Blob => {
  const raw = base64.includes(',') ? base64.split(',')[1] : base64
  const binary = atob(raw)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new Blob([bytes], { type: mimeType || 'image/png' })
}

/**
 * 读取 axios 错误信息：detail 可能是字符串或 FastAPI 的校验错误数组，
 * 都转成可读文本；无响应时退回 Error.message。
 */
const readApiError = (err: unknown): string | undefined => {
  if (typeof err !== 'object' || err === null) return undefined
  const message = 'message' in err && typeof err.message === 'string' ? err.message : undefined
  if (!('response' in err)) return message

  const response = err.response
  if (typeof response !== 'object' || response === null) return message
  const status = 'status' in response && typeof response.status === 'number' ? response.status : undefined
  const data = 'data' in response ? response.data : undefined
  if (typeof data !== 'object' || data === null || !('detail' in data)) return message

  const raw = data.detail
  let detail: string | undefined
  if (typeof raw === 'string') {
    detail = raw
  } else if (Array.isArray(raw)) {
    detail = raw
      .map((item) =>
        typeof item === 'object' && item !== null && 'msg' in item && typeof item.msg === 'string'
          ? item.msg
          : String(item),
      )
      .join('；')
  }
  if (!detail) return message
  return status ? `HTTP ${status}：${detail}` : detail
}

const INVALID_FILE_CHARS = /[\\/:*?"<>|]/g
const RESERVED_FILE_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** 用二维码内容生成下载文件名：替换非法字符、去掉首尾点和空格并限长。 */
const contentFileName = (text: string): string => {
  const cleaned = Array.from(text)
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0
      return code >= 0x20 && code !== 0x7f
    })
    .join('')
    .replace(INVALID_FILE_CHARS, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
  const base = Array.from(cleaned).slice(0, 60).join('') || 'qrcode'
  return `${RESERVED_FILE_NAMES.test(base) ? `${base}-` : base}.png`
}

const downloadFromUrl = (url: string, filename: string) => {
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
}

const QrcodeGenerator: React.FC = () => {
  const [text, setText] = useState('')
  const [size, setSize] = useState(256)
  const [level, setLevel] = useState<'L' | 'M' | 'Q' | 'H'>('M')
  const [withLabel, setWithLabel] = useState(false)
  const [qr, setQr] = useState<QrcodeResult | null>(null)
  const [qrSize, setQrSize] = useState(256)
  // 合成结果与生成参数绑定：参数变化后旧结果自动失效，不需要在 effect 里同步清空
  const [labeled, setLabeled] = useState<{ key: string; value: ComposedQr } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  // CSV 批量生成：解析规则集中在这里
  const csv = useCsvFile()
  const [csvColumn, setCsvColumn] = useState('0')
  const [batchJob, setBatchJob] = useState<BatchJobStatus | null>(null)
  const [batchLoading, setBatchLoading] = useState(false)
  const [batchDownloading, setBatchDownloading] = useState(false)
  const [batchError, setBatchError] = useState('')
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pollStoppedRef = useRef(false)

  const handleGenerate = async () => {
    if (!text.trim()) {
      setError('需要提供二维码内容')
      return
    }

    setError('')
    setLoading(true)
    setQr(null)

    try {
      const res = await api.post<{ result: QrcodeResult }>('/tools/qrcode', {
        text,
        size,
        level,
      })
      setQr(res.data.result)
      setQrSize(size)
    } catch (err: unknown) {
      setError(readApiError(err) || '系统发生错误')
    } finally {
      setLoading(false)
    }
  }

  // 带文本时异步把二维码与文字合成一张图；关闭时直接用原始二维码
  useEffect(() => {
    if (!qr || !withLabel) return
    let cancelled = false
    void composeLabeledQr(qr.data_uri, qr.text, qrSize)
      .then((value) => {
        if (!cancelled) setLabeled({ key: `${qr.text}|${qrSize}`, value })
      })
      .catch(() => {
        if (!cancelled) setLabeled(null)
      })
    return () => {
      cancelled = true
    }
  }, [qr, qrSize, withLabel])

  const labeledKey = qr ? `${qr.text}|${qrSize}` : ''
  const currentLabeled = withLabel && labeled?.key === labeledKey ? labeled.value : null

  const handleDownload = () => {
    if (!qr) {
      return
    }
    const filename = contentFileName(qr.text)
    if (currentLabeled) {
      downloadFromUrl(URL.createObjectURL(currentLabeled.blob), filename)
      return
    }
    const blob = base64ToBlob(qr.base64, qr.mime_type)
    downloadFromUrl(URL.createObjectURL(blob), filename)
  }

  const resetCsv = () => {
    csv.reset()
    setCsvColumn('0')
    setBatchJob(null)
    setBatchError('')
  }

  const handleCsvSelect = async (file: File) => {
    resetCsv()
    await csv.load(file)
    setCsvColumn('0')
  }

  const pollBatchJob = async (jobId: string) => {
    try {
      const res = await api.get<BatchJobStatus>(`/tools/qrcode/batch-jobs/${jobId}`)
      if (pollStoppedRef.current) return
      setBatchJob(res.data)
      if (res.data.status === 'failed') {
        setBatchError(res.data.message || '批量生成失败')
      }
      if (res.data.status === 'running') {
        pollTimerRef.current = setTimeout(() => void pollBatchJob(jobId), 700)
      }
    } catch (err: unknown) {
      if (pollStoppedRef.current) return
      setBatchError(readApiError(err) || '获取批量进度失败')
      setBatchJob((current) => (current ? { ...current, status: 'failed' } : current))
    }
  }

  const handleBatchGenerate = async () => {
    const columnIndex = Number(csvColumn)
    const texts = csv.rows
      .map((row) => String(row[columnIndex] ?? '').trim())
      .filter((value) => value !== '')
    if (texts.length === 0) {
      setBatchError('该列没有可用内容')
      return
    }

    setBatchError('')
    setBatchJob(null)
    setBatchLoading(true)
    try {
      const res = await api.post<{ job_id: string; total: number }>(
        '/tools/qrcode/batch-jobs',
        { texts, size, level, with_label: withLabel },
      )
      setBatchJob({
        job_id: res.data.job_id,
        status: 'running',
        total: res.data.total,
        processed: 0,
        failed: 0,
        errors: [],
      })
      pollStoppedRef.current = false
      pollTimerRef.current = setTimeout(() => void pollBatchJob(res.data.job_id), 500)
    } catch (err: unknown) {
      setBatchError(readApiError(err) || '批量生成失败')
    } finally {
      setBatchLoading(false)
    }
  }

  const handleDownloadZip = async () => {
    if (!batchJob) return
    setBatchDownloading(true)
    setBatchError('')
    try {
      const res = await api.get<Blob>(`/tools/qrcode/batch-jobs/${batchJob.job_id}/zip`, {
        responseType: 'blob',
      })
      downloadFromUrl(URL.createObjectURL(res.data), 'qrcodes.zip')
    } catch (err: unknown) {
      setBatchError(readApiError(err) || '下载失败')
    } finally {
      setBatchDownloading(false)
    }
  }

  const batchRunning = batchJob?.status === 'running'
  const batchDone = batchJob?.status === 'done'
  const batchTotal = batchJob?.total ?? 0
  const batchProcessed = batchJob?.processed ?? 0
  const batchFailed = batchJob?.failed ?? 0
  const batchSuccessCount = batchTotal - batchFailed
  const batchPercent =
    batchTotal > 0 ? Math.min(100, Math.round((batchProcessed / batchTotal) * 100)) : 0
  const batchFailureReasons = (batchJob?.errors ?? [])
    .map((item) => `${item.reason}（${item.count}）`)
    .join('；')

  // 组件卸载时停止轮询，避免卸载后继续 setState
  useEffect(
    () => () => {
      pollStoppedRef.current = true
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
    },
    [],
  )

  const previewSrc = currentLabeled?.dataUrl ?? qr?.data_uri
  const previewSize = Math.min(qrSize, 512)

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>参数</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <Field data-invalid={Boolean(error) || undefined}>
                <FieldLabel htmlFor="qrcode-text">二维码内容</FieldLabel>
                <Textarea
                  id="qrcode-text"
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  spellCheck={false}
                  aria-invalid={Boolean(error)}
                  rows={6}
                />
                {error ? (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                ) : null}
              </Field>
              <Field>
                <FieldLabel htmlFor="qrcode-size">尺寸</FieldLabel>
                <input
                  type="range"
                  id="qrcode-size"
                  min={64}
                  max={1024}
                  step={8}
                  value={size}
                  onChange={(event) => setSize(Number(event.target.value))}
                  aria-label="二维码尺寸"
                  className="w-full"
                />
                <FieldDescription>{size}px</FieldDescription>
              </Field>
              <Field>
                <FieldLabel>纠错级别</FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {ERROR_LEVELS.map((option) => (
                    <Button
                      key={option.value}
                      type="button"
                      size="sm"
                      variant={level === option.value ? 'default' : 'outline'}
                      onClick={() => setLevel(option.value)}
                      aria-pressed={level === option.value}
                    >
                      {option.label}
                      <span className="text-xs opacity-70">{option.detail}</span>
                    </Button>
                  ))}
                </div>
              </Field>
              <Field>
                <label
                  htmlFor="qrcode-with-label"
                  className="flex cursor-pointer items-center gap-2 text-sm font-medium"
                >
                  <Checkbox
                    id="qrcode-with-label"
                    checked={withLabel}
                    onCheckedChange={(checked) => setWithLabel(Boolean(checked))}
                  />
                  二维码下方显示文本
                </label>
                <FieldDescription>
                  勾选后预览与下载的图片会在二维码下方排出内容文字，批量生成同样生效。
                </FieldDescription>
              </Field>
              <Field>
                <Button onClick={() => void handleGenerate()} disabled={loading}>
                  {loading ? <Spinner data-icon="inline-start" /> : null}
                  生成二维码
                </Button>
              </Field>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>预览</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-72 flex-col items-center justify-center">
            {loading ? (
              <Spinner />
            ) : qr && previewSrc ? (
              <div className="flex flex-col items-center gap-4">
                <img
                  src={previewSrc}
                  alt={`二维码：${qr.text}`}
                  width={previewSize}
                  className="h-auto w-full max-w-xs object-contain"
                />
                {withLabel ? null : (
                  <p className="max-w-xs truncate text-sm text-muted-foreground">
                    {qr.text}
                  </p>
                )}
                <Button type="button" variant="outline" onClick={handleDownload}>
                  <Download data-icon="inline-start" />
                  下载 PNG
                </Button>
              </div>
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>等待内容</EmptyTitle>
                  <EmptyDescription>输入文本后生成二维码。</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>批量生成（CSV）</CardTitle>
          <CardDescription>
            导入 CSV 后选择一列，按该列内容批量生成二维码；勾选「二维码下方显示文本」时每张都带标签。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-4 md:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="qrcode-csv">CSV 文件</FieldLabel>
              <FileDropZone
                id="qrcode-csv"
                label="CSV 文件"
                description="首行作为表头"
                accept=".csv,text/csv"
                file={csv.file}
                compact
                disabled={batchLoading}
                onSelect={(file) => void handleCsvSelect(file)}
                onClear={resetCsv}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="qrcode-csv-column">内容列</FieldLabel>
              <Select
                value={csvColumn}
                onValueChange={setCsvColumn}
                disabled={csv.headers.length === 0 || batchLoading}
              >
                <SelectTrigger id="qrcode-csv-column">
                  <SelectValue placeholder="选择列" />
                </SelectTrigger>
                <SelectContent>
                  {csv.headers.map((header) => (
                    <SelectItem key={header.key} value={String(header.index)}>
                      {header.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldDescription>
                {csv.rows.length > 0 ? `${csv.rows.length} 行数据` : '导入 CSV 后选择列'}
              </FieldDescription>
            </Field>
          </div>

          {batchError || csv.error ? (
            <Alert variant="destructive">
              <AlertDescription>{batchError || csv.error}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              onClick={() => void handleBatchGenerate()}
              disabled={batchLoading || batchRunning || csv.rows.length === 0}
            >
              {batchLoading || batchRunning ? (
                <Spinner data-icon="inline-start" />
              ) : null}
              批量生成
            </Button>
            {batchDone && batchSuccessCount > 0 ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleDownloadZip()}
                disabled={batchDownloading}
              >
                {batchDownloading ? (
                  <Spinner data-icon="inline-start" />
                ) : (
                  <Images data-icon="inline-start" />
                )}
                下载 ZIP
              </Button>
            ) : null}
          </div>

          {batchRunning ? (
            <div className="flex flex-col gap-1">
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300"
                  style={{ width: `${batchPercent}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                正在生成 {batchProcessed} / {batchTotal}（{batchPercent}%）
              </p>
            </div>
          ) : null}

          {batchJob && !batchRunning ? (
            <p className="text-xs text-muted-foreground">
              已生成 {batchSuccessCount} 张
              {batchFailed > 0 ? (
                <span className="text-destructive">
                  {' '}
                  · 失败 {batchFailed} 张
                  {batchFailureReasons ? `（${batchFailureReasons}）` : null}
                </span>
              ) : null}
            </p>
          ) : null}
        </CardContent>
      </Card>

    </div>
  )
}

export default QrcodeGenerator
