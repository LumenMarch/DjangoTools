import { queryOptions, useQuery } from '@tanstack/react-query';

import api from '../api/axios';

export interface ToolUsageStat {
  slug: string;
  count: number;
}

export const toolUsageQueryKey = ['tool-usage'] as const;

export const toolUsageQueryOptions = queryOptions({
  queryKey: toolUsageQueryKey,
  queryFn: () =>
    api.get<ToolUsageStat[]>('/tools-meta/usage').then((response) => response.data),
  staleTime: 60 * 1000,
  retry: 1,
});

/** 当前用户各工具的调用次数（主页「常用工具」按此排序）。 */
export function useToolUsage(enabled: boolean) {
  return useQuery({ ...toolUsageQueryOptions, enabled });
}
