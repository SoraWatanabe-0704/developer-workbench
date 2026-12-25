import { item, wire, type Drawing, type Kind } from '@shared/diagram'
import { arrange, shape } from './generate'
import { tr } from '../lib/dbText'
export function templates() {
  const t = tr
  const flow =
    (names: [string, Kind, string?][], pairs: [number, number, string?][], vertical = false) =>
    () =>
      arrange(
        {
          nodes: names.map(([s, k, d], i) => shape(k, 'n' + i, s, d)),
          edges: pairs.map(([a, b, label], i) => wire('e' + i, 'n' + a, 'n' + b, label))
        },
        vertical
      )
  return [
    {
      name: t('微服务架构', 'Microservices'),
      icon: 'architecture',
      make: flow(
        [
          ['Client', 'start'],
          ['API Gateway', 'gateway'],
          [t('订单服务', 'Orders'), 'service'],
          [t('用户服务', 'Identity'), 'service'],
          ['Kafka', 'queue'],
          ['MySQL', 'database'],
          ['Redis', 'cache']
        ],
        [
          [0, 1, 'HTTPS'],
          [1, 2],
          [1, 3],
          [2, 4, 'Event'],
          [2, 5],
          [3, 6]
        ]
      )
    },
    {
      name: t('审批流程', 'Approval flow'),
      icon: 'flow',
      make: flow(
        [
          [t('提交', 'Submit'), 'start'],
          [t('审核通过？', 'Approve?'), 'decision'],
          [t('执行', 'Run'), 'box'],
          [t('退回', 'Return'), 'note'],
          [t('完成', 'Done'), 'start']
        ],
        [
          [0, 1],
          [1, 2, t('是', 'Yes')],
          [1, 3, t('否', 'No')],
          [2, 4]
        ],
        true
      )
    },
    {
      name: t('网络拓扑', 'Topology'),
      icon: 'network',
      make: flow(
        [
          ['Internet', 'cloud'],
          ['Nginx', 'gateway'],
          ['Web 01', 'server'],
          ['Web 02', 'server'],
          ['PostgreSQL', 'database']
        ],
        [
          [0, 1],
          [1, 2],
          [1, 3],
          [2, 4],
          [3, 4]
        ],
        true
      )
    },
    {
      name: t('思维导图', 'Mind map'),
      icon: 'mind',
      make: flow(
        [
          [t('产品目标', 'Goals'), 'start'],
          [t('用户', 'Users'), 'box'],
          [t('功能', 'Features'), 'box'],
          [t('里程碑', 'Milestones'), 'box'],
          [t('调研', 'Research'), 'note'],
          [t('原型', 'Prototype'), 'note']
        ],
        [
          [0, 1],
          [0, 2],
          [0, 3],
          [1, 4],
          [2, 5]
        ]
      )
    },
    {
      name: t('UML 类图', 'UML classes'),
      icon: 'uml',
      make: flow(
        [
          ['Customer', 'class', '+ id: Long\n+ name: String'],
          ['Order', 'class', '+ id: Long\n+ total: BigDecimal\n+ pay(): void']
        ],
        [[0, 1, '1 : N']]
      )
    },
    {
      name: t('业务泳道', 'Swimlanes'),
      icon: 'lane',
      make: (): Drawing => ({
        nodes: [
          { ...shape('lane', 'l1', 'Client'), x: 10, y: 20 },
          { ...shape('lane', 'l2', 'API'), x: 10, y: 225 },
          item('a', 'Request', 'start', { x: 55, y: 92 }),
          item('b', 'Process', 'service', { x: 270, y: 290 }),
          item('c', 'Response', 'box', { x: 473, y: 92 })
        ],
        edges: [wire('ab', 'a', 'b'), wire('bc', 'b', 'c')]
      })
    },
    {
      name: t('状态机', 'State machine'),
      icon: 'state',
      make: flow(
        [
          ['Pending', 'start'],
          ['Paid', 'box'],
          ['Shipped', 'box'],
          ['Completed', 'start'],
          ['Cancelled', 'note']
        ],
        [
          [0, 1, 'pay'],
          [1, 2],
          [2, 3],
          [0, 4]
        ]
      )
    }
  ]
}
