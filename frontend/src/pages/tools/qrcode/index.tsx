import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'

import api from '@/api/axios'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { readApiError } from './apiError'
import { BatchCard } from './BatchCard'
import { downloadFromUrl } from './download'
import { composeLabeledQr, type ComposedQr } from './labeledQr'

interface QrcodeResult {
  mime_type: string
  text: string
  base64: string
  data_uri: string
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

      <BatchCard size={size} level={level} withLabel={withLabel} />
    </div>
  )
}

export default QrcodeGenerator
