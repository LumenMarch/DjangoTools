import { useState } from 'react'
import { Images } from 'lucide-react'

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
import { useBatchJob } from './useBatchJob'
import { useCsvFile } from './useCsvFile'

interface BatchCardProps {
  size: number
  level: 'L' | 'M' | 'Q' | 'H'
  withLabel: boolean
}

/** CSV 批量生成：导入数据、启动后台任务并展示进度与 ZIP 下载。 */
export function BatchCard({ size, level, withLabel }: BatchCardProps) {
  const batch = useBatchJob()
  const csv = useCsvFile()
  const [csvColumn, setCsvColumn] = useState('0')

  const resetCsv = () => {
    csv.reset()
    setCsvColumn('0')
    batch.reset()
  }

  const handleCsvSelect = async (file: File) => {
    resetCsv()
    await csv.load(file)
    setCsvColumn('0')
  }

  const handleStart = () => {
    const columnIndex = Number(csvColumn)
    const texts = csv.rows
      .map((row) => String(row[columnIndex] ?? '').trim())
      .filter((value) => value !== '')
    void batch.start({ texts, size, level, withLabel })
  }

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
              disabled={batch.starting}
              onSelect={(file) => void handleCsvSelect(file)}
              onClear={resetCsv}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="qrcode-csv-column">内容列</FieldLabel>
            <Select
              value={csvColumn}
              onValueChange={setCsvColumn}
              disabled={csv.headers.length === 0 || batch.starting}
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

        {batch.error || csv.error ? (
          <Alert variant="destructive">
            <AlertDescription>{batch.error || csv.error}</AlertDescription>
          </Alert>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            onClick={handleStart}
            disabled={batch.starting || batch.running || csv.rows.length === 0}
          >
            {batch.starting || batch.running ? (
              <Spinner data-icon="inline-start" />
            ) : null}
            批量生成
          </Button>
          {batch.done && batch.successCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => void batch.downloadZip()}
              disabled={batch.downloading}
            >
              {batch.downloading ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <Images data-icon="inline-start" />
              )}
              下载 ZIP
            </Button>
          ) : null}
        </div>

        {batch.running ? (
          <div className="flex flex-col gap-1">
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{ width: `${batch.percent}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              正在生成 {batch.processed} / {batch.total}（{batch.percent}%）
            </p>
          </div>
        ) : null}

        {batch.job && !batch.running ? (
          <p className="text-xs text-muted-foreground">
            已生成 {batch.successCount} 张
            {batch.failed > 0 ? (
              <span className="text-destructive">
                {' '}
                · 失败 {batch.failed} 张
                {batch.failureReasons ? `（${batch.failureReasons}）` : null}
              </span>
            ) : null}
          </p>
        ) : null}
      </CardContent>
    </Card>
  )
}
