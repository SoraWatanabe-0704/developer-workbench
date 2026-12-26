import type { ApproveCommand } from '../services/ssh/approvedExec'

export type Handler = (event: Electron.IpcMainInvokeEvent, ...args: never[]) => unknown
export type Register = (channel: string, handler: Handler) => void
export type ApprovalFor = (event: Electron.IpcMainInvokeEvent) => ApproveCommand
