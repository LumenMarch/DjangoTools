/** 读取 axios 错误信息：detail 可能是字符串或 FastAPI 的校验错误数组。 */
export const readApiError = (err: unknown): string | undefined => {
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
