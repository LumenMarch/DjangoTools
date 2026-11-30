import { useEffect, useRef, useState } from 'react'
import { Images } from 'lucide-react'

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
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { readApiError } from './apiError'
import { downloadFromUrl } from './download'
import { useCsvFile } from './useCsvFile'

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

interface BatchCardProps {
  size: number
  level: 'L' | 'M' | 'Q' | 'H'
  withLabel: boolean
}

/** CSV 批量生成：创建后台任务、轮询进度并下载服务端打包的 ZIP。 */
export function BatchCard({ size, level, withLabel }: BatchCardProps) {
  const csv = useCsvFile()
  const [csvColumn, setCsvColumn] = useState('0')
  const [batchJob, setBatchJob] = useState<BatchJobStatus | null>(null)
  const [batchLoading, setBatchLoading] = useState(false)
  const [batchDownloading, setBatchDownloading] = useState(false)
  const [batchError, setBatchError] = useState('')
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pollStoppedRef = useRef(false)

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

  return (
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
            {batchLoading || batchRunning ? <Spinner data-icon="inline-start" /> : null}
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
  )
}
