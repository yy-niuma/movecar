/**
 * 车主「夜间免打扰（静音时段）」判定 —— 纯函数，全部可单测。
 *
 * 语义刻意做成**可穿透**，不是硬静音（挪车是紧急场景，硬堵掉会害了真被堵的人）：
 *   - 窗口内默认 **不推送**，但会把「几点结束」如实回给扫码者；
 *   - 扫码者页面上会出现「仍然立即通知（越过免打扰）」按钮，带上 `preempt: true`
 *     再发一次就立刻推，推送标题带 🌙 标记，车主一眼知道这是越过免打扰的急事。
 *   - 窗口支持跨零点（23:00 → 07:00）；起止相同非法（否则到底开还是关说不清，
 *     校验层就会拒绝）。
 *   - 时区用 cfg.timezoneOffsetHours（默认 UTC+8，与「日额度按什么时区切分」同一口径）。
 */

/** 静音起止的可接受写法：H:MM 或 HH:MM（00:00 ~ 23:59）。 */
const HM_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/** 默认窗口：跨零点 23:00 → 07:00（车主没填时间时用它）。 */
export const MUTE_DEFAULT = { start: '23:00', end: '07:00' };

/** "23:00" → 1380（当天第几分钟）；非法返回 null。 */
export function parseHm(raw) {
  const m = HM_RE.exec(String(raw ?? '').trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 1380 → "23:00"（回写 owner / 推送文案统一用它）。 */
export function formatHm(minutes) {
  const m = Math.max(0, Math.min(1439, Math.round(minutes)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/**
 * 把 owner 上的 mute_* 归一化成 {enabled, start, end}。
 * 历史记录没有这三个字段（老车主）→ enabled=false，行为与上线前完全一致。
 * 时间非法 / 起止相同 → 当「关闭」处理（宁可漏静音，不可因脏数据把通知全吞掉）。
 */
export function muteConfigOf(owner) {
  const start = parseHm(owner?.mute_start ?? MUTE_DEFAULT.start);
  const end = parseHm(owner?.mute_end ?? MUTE_DEFAULT.end);
  const valid = start !== null && end !== null && start !== end;
  return {
    enabled: Boolean(owner?.mute_enabled) && valid,
    start: valid ? start : null,
    end: valid ? end : null,
  };
}

/** 该时刻是否落在静音窗口内（按 tzOffsetHours 切「当天」）。 */
export function inMuteWindow(nowMs, mute, tzOffsetHours = 8) {
  if (!mute?.enabled || mute.start === null || mute.end === null) return false;
  const local = new Date(nowMs + tzOffsetHours * 3_600_000);
  const minutes = local.getUTCHours() * 60 + local.getUTCMinutes();
  // start < end → 当天内的一段；start > end → 跨零点（[start,24:00) ∪ [00:00,end)）
  return mute.start < mute.end
    ? minutes >= mute.start && minutes < mute.end
    : minutes >= mute.start || minutes < mute.end;
}

/** 窗口结束的绝对毫秒时间 —— 用来告诉扫码者「几点之后才会送达」。 */
export function muteEndMs(nowMs, mute, tzOffsetHours = 8) {
  if (!mute?.enabled || mute.end === null) return nowMs;
  const tz = tzOffsetHours * 3_600_000;
  const localNow = nowMs + tz;
  const local = new Date(localNow);
  // 客户端的「今天」零点（本地时区），以 UTC 毫秒表示
  const dayStartLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  let endLocal = dayStartLocal + mute.end * 60_000;
  // 今天的结束点已经过了（含恰好等于）→ 顺延到明天。跨零点窗口自然走到这条。
  if (endLocal <= localNow) endLocal += 86_400_000;
  return endLocal - tz;
}
