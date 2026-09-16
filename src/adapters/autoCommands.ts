import { Context, h, Session } from 'koishi'
import { Config } from '../config'
import { AutoCollector, CollectTrace } from '../collectors'
import { truncate } from './render'
import { COLLECT_MODES, DEFAULT_COLLECT_LIMITS, GROUP_SCOPES } from '../types'

const DEFAULT_HOUR_LIMIT = DEFAULT_COLLECT_LIMITS.hour
const DEFAULT_DAY_LIMIT = DEFAULT_COLLECT_LIMITS.day

const RECENT_RECORDS = 6
const DEBUG_LINES = 15

export function registerAutoCollectCommands(
    ctx: Context,
    config: Config,
    autoCollector: AutoCollector,
) {
    const emojiluna = ctx.emojiluna

    ctx.command('emojiluna.auto', '自动获取表情包')
        .action(() => '可用子命令: status / probe / toggle / reset')

    ctx.command('emojiluna.auto.status', '查看自动获取状态与拦截统计').action(
        () => formatStatus(config, autoCollector)
    )

    ctx.command('emojiluna.auto.probe', '逐闸门判定本条或引用消息中的图片')
        .option('save', '-s 判定通过后实际入库')
        .action(async ({ session, options }) => {
            const images = pickImages(session)
            if (!images.length) {
                return '本条消息中没有图片。请发送“图片 + 本指令”，或引用一条带图片的消息再执行。'
            }

            const trace = await autoCollector.probe(
                session,
                !options.save,
                images,
            )
            return [
                options.save
                    ? '自动获取判定（允许实际入库）'
                    : '自动获取判定（试运行，加 -s 才会入库）',
                ...formatTrace(trace),
            ].join('\n')
        })

    ctx.command(
        'emojiluna.auto.toggle [state:string]',
        '临时开启或关闭自动获取（on/off/auto）',
    ).action((_, state) => {
        const value = (state ?? '').toLowerCase()
        if (['on', '开', 'true', '1'].includes(value)) {
            autoCollector.setEnabled(true)
            return '自动获取已临时开启（热重载或配置更新后回到配置值）'
        }
        if (['off', '关', 'false', '0'].includes(value)) {
            autoCollector.setEnabled(false)
            return '自动获取已临时关闭（热重载或配置更新后回到配置值）'
        }
        if (!value || ['auto', '配置'].includes(value)) {
            autoCollector.setEnabled(null)
            return `已恢复跟随配置：${config.autoCollect ? '开启' : '关闭'}`
        }
        return '状态只能是 on / off / auto'
    })

    ctx.command('emojiluna.auto.reset', '清零统计与限流计数').action(
        () => {
            autoCollector.resetCounters()
            return '统计、限流计数与调试日志已清零'
        }
    )

    ctx.command('emojiluna.debug', '查看调试日志')
        .option('lines', '-l <lines:number> 显示行数', { fallback: DEBUG_LINES })
        .action(({ options }) => {
            if (!config.debug) {
                return '调试日志未开启，请在配置项「调试配置」中打开 debug（或在控制台执行 emojiluna.debug 前先启用）。'
            }
            const limit = Math.max(1, Math.min(Number(options.lines) || DEBUG_LINES, config.logLimit))
            const records = emojiluna.debug.recent(limit)
            return records.length
                ? `调试日志 (最近 ${records.length} 条):\n${records.map((line) => ` - ${truncate(line, 160)}`).join('\n')}`
                : '调试日志为空（尚未有匹配的调试事件）'
        })
}

function pickImages(session: Session): h[] {
    const direct = h.select(session.elements ?? [], 'img')
    if (direct.length) return direct
    return h.select(session.quote?.elements ?? [], 'img')
}

function formatTrace(trace: CollectTrace[]): string[] {
    return trace.map(
        (step) => `${step.ok ? '[通过]' : '[拦截]'} ${step.gate}：${step.detail}`,
    )
}

function formatStatus(config: Config, autoCollector: AutoCollector): string {
    const stats = autoCollector.stats()
    const scope =
        config.groupScope === GROUP_SCOPES.whitelist
            ? `群聊仅白名单（${config.whitelistGroups.length} 个）`
            : config.groupScope === GROUP_SCOPES.blacklist
              ? `群聊排除黑名单（${config.blacklistGroups.length} 个）`
              : '群聊为所有群'

    const lines = [
        '自动获取状态',
        `运行: ${stats.enabled ? '开启' : '关闭'}（配置 ${stats.configured ? '开启' : '关闭'}）`,
        `范围: ${scope} | 私聊 ${config.collectDirect ? '开启' : '关闭'}`,
        `模式: ${stats.mode === COLLECT_MODES.instant ? '出现即收集' : `窗口 ${config.frequencyWindow} 分钟内满 ${config.emojiFrequencyThreshold} 次`}`,
        `条件: ${config.minEmojiSize}KB-${config.maxEmojiSize}MB${config.minEdgePixels ? ` | 短边≥${config.minEdgePixels}px` : ''} | 相似度阈值 ${config.similarityThreshold}`,
        `取源: HTTP ${config.fetchTimeout}ms 超时 | 本地路径 ${config.allowLocalPaths ? '允许' : '禁止'}${config.localPathRoots.length ? `（限定 ${config.localPathRoots.length} 个目录）` : ''}`,
        `AI: 类型过滤 ${config.enableImageTypeFilter ? `开启（超时 ${config.aiFilterTimeout}ms，兜底 ${config.aiFilterFallback}）` : '关闭'} | 入库后分析 ${config.autoAnalyze ? '开启' : '关闭'}`,
        `限流: 单会话 ${quotaSummary(config)} | 全局 ${config.globalDayLimit || '不限'}/日 | 库存上限 ${config.maxEmojiCount}`,
        `统计: 收到 ${stats.seen} 张 | 成功 ${stats.collected} 张 | 队列 ${stats.queue}/${config.autoCollectQueueSize} | 处理中 ${stats.active} | 特征 ${stats.signatures}${stats.preloaded ? '' : '（预热中）'}`,
    ]

    const rejected = Object.entries(stats.rejected).sort(
        (a, b) => b[1] - a[1],
    )
    if (rejected.length) {
        lines.push(`拦截: ${rejected.map(([gate, count]) => `${gate} ${count}`).join(' | ')}`)
    }

    if (stats.recent.length) {
        lines.push('最近记录:')
        for (const text of stats.recent.slice(-RECENT_RECORDS)) {
            lines.push(` - ${truncate(text, 160)}`)
        }
    }

    if (config.debug) {
        lines.push(`提示: 调试日志已开启，使用 emojiluna.debug 查看最近 ${config.logLimit} 条。`)
    }
    return lines.join('\n')
}

function quotaSummary(config: Config): string {
    const overrides = Object.keys(config.groupAutoCollectLimit ?? {}).length
    const scope = overrides ? `，按群覆盖 ${overrides} 个` : ''
    return `默认 ${DEFAULT_HOUR_LIMIT}/小时、${DEFAULT_DAY_LIMIT}/日${scope}`
}
