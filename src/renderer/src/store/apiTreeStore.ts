import { create } from 'zustand'

interface ApiTreeState {
  version: number
  bump: () => void
}

/** API 集合树刷新信号：任何地方修改了集合/请求后调用 bump()，侧边栏与 API 模块随之刷新 */
export const useApiTree = create<ApiTreeState>((set) => ({
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 }))
}))