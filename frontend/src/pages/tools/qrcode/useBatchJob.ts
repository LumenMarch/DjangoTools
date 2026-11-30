import { useEffect, useRef, useState } from 'react'

import api from '@/api/axios'
import { readApiError } from './apiError'
import { downloadFromUrl } from './download'

export interface BatchJobError {
  reason: string
  count: number
}

export interface BatchJobStatus {
  job_id: string
  status: 'running' | 'done' | 'failed'
  total: number
  processed: number
  failed: number
  errors: BatchJobError[]
  message?: string
}

interface StartOptions {
  texts: string[]
  size: number
  level: string
  withLabel: boolean
}

/** 批量任务状态：创建任务、轮询进度、下载 ZIP，并派生出展示用统计。 */
export function useBatchJob() {
  const [job, setJob] = useState<BatchJobStatus | null>(null)
  const [starting, setStarting] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState('')
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stoppedRef = useRef(false)

  const reset = () => {
    setJob(null)
    setError('')
  }

  const poll = async (jobId: string) => {
    try {
      const res = await api.get<BatchJobStatus>(`/tools/qrcode/batch-jobs/${jobId}`)
      if (stoppedRef.current) return
      setJob(res.data)
      if (res.data.status === 'failed') {
        setError(res.data.message || '批量生成失败')
      }
      if (res.data.status === 'running') {
        timerRef.current = setTimeout(() => void poll(jobId), 700)
      }
    } catch (err: unknown) {
      if (stoppedRef.current) return
      setError(readApiError(err) || '获取批量进度失败')
      setJob((current) => (current ? { ...current, status: 'failed' } : current))
    }
  }

  const start = async ({ texts, size, level, withLabel }: StartOptions) => {
    if (texts.length === 0) {
      setError('该列没有可用内容')
      return
    }
    setError('')
    setJob(null)
    setStarting(true)
    try {
      const res = await api.post<{ job_id: string; total: number }>(
        '/tools/qrcode/batch-jobs',
        { texts, size, level, with_label: withLabel },
      )
      setJob({
        job_id: res.data.job_id,
        status: 'running',
        total: res.data.total,
        processed: 0,
        failed: 0,
        errors: [],
      })
      stoppedRef.current = false
      timerRef.current = setTimeout(() => void poll(res.data.job_id), 500)
    } catch (err: unknown) {
      setError(readApiError(err) || '批量生成失败')
    } finally {
      setStarting(false)
    }
  }

  const downloadZip = async () => {
    if (!job) return
    setDownloading(true)
    setError('')
    try {
      const res = await api.get<Blob>(`/tools/qrcode/batch-jobs/${job.job_id}/zip`, {
        responseType: 'blob',
      })
      downloadFromUrl(URL.createObjectURL(res.data), 'qrcodes.zip')
    } catch (err: unknown) {
      setError(readApiError(err) || '下载失败')
    } finally {
      setDownloading(false)
    }
  }

  useEffect(
    () => () => {
      stoppedRef.current = true
      if (timerRef.current) clearTimeout(timerRef.current)
    },
    [],
  )

  const running = job?.status === 'running'
  const done = job?.status === 'done'
  const total = job?.total ?? 0
  const processed = job?.processed ?? 0
  const failed = job?.failed ?? 0
  const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0
  const failureReasons = (job?.errors ?? [])
    .map((item) => `${item.reason}（${item.count}）`)
    .join('；')

  return {
    job,
    starting,
    downloading,
    error,
    running,
    done,
    total,
    processed,
    failed,
    percent,
    successCount: total - failed,
    failureReasons,
    start,
    downloadZip,
    reset,
  }
}
