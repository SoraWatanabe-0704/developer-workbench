import { lazy, Suspense, type ComponentType } from 'react'

export { q, generateCreateTableSql } from './database/tableSql'
export { parseCsv } from './database/parseCsv'

function onDemand<P extends { open: boolean }>(Dialog: ComponentType<P>) {
  return function DeferredDialog(props: P) {
    if (!props.open) return null
    return (
      <Suspense fallback={null}>
        <Dialog {...props} />
      </Suspense>
    )
  }
}

export const CreateTableModal = onDemand(lazy(() => import('./database/CreateTableModal').then((m) => ({ default: m.CreateTableModal }))))
export const AlterTableModal = onDemand(lazy(() => import('./database/AlterTableModal').then((m) => ({ default: m.AlterTableModal }))))
export const ImportDataModal = onDemand(lazy(() => import('./database/ImportDataModal').then((m) => ({ default: m.ImportDataModal }))))
export const TransferDataModal = onDemand(
  lazy(() => import('./database/TransferDataModal').then((m) => ({ default: m.TransferDataModal })))
)
export const SchemaCompareModal = onDemand(
  lazy(() => import('./database/SchemaCompareModal').then((m) => ({ default: m.SchemaCompareModal })))
)
export const DumpRestoreModal = onDemand(lazy(() => import('./database/DumpRestoreModal').then((m) => ({ default: m.DumpRestoreModal }))))
export const ErDiagramModal = onDemand(lazy(() => import('./database/ErDiagramModal').then((m) => ({ default: m.ErDiagramModal }))))
