/**
 * KV 访问层。
 *
 * key 前缀就是数据契约，改它等于数据迁移，动之前先看这份清单：
 *   owner:<token>                  —— 车主记录（JSON）
 *   owner_bark:<barkKey>           —— Bark Key → token 索引
 *   scan:<scanId>                  —— 二维码 → 车主
 *   notif:<id>                     —— 通知记录（带 TTL）
 *   notif_key:<confirmKey>         —— 确认 key → 通知 id
 *   rl:ip:<ip>                     —— 请求方 IP 的限流记录（JSON：{h, n, cd:{token:until}}）
 *   rl:reg:<ip>:<hour>             —— 每个 IP 每小时的注册次数（注册限流）
 *   history:<token>                —— 车主最近 50 条通知摘要
 *
 * ⚠️ `rl:ip:` 把「每小时次数」和「对每位车主的冷却」合在同一个键里：原来一次通知
 * 要写 rl:hour + rl:cd 两个键，现在只要一个。KV 免费额度 1000 写/天，写次数就是容量。
 *
 * ⚠️ 车牌不再建索引：`owner_plate:` 曾经用来「防同一车牌重复注册」，但那条规则已经取消
 * （硬拒挡不住占坑，反而变成探测口子）。索引只写不读，纯属浪费写额度，已删除。
 */

export const KEYS = {
  owner: (token) => `owner:${token}`,
  ownerByBark: (barkKey) => `owner_bark:${barkKey}`,
  scan: (scanId) => `scan:${scanId}`,
  notif: (id) => `notif:${id}`,
  notifKey: (key) => `notif_key:${key}`,
  ipRate: (ip) => `rl:ip:${ip}`,
  bucket: (bucket, ip, hour) => `rl:${bucket}:${ip}:${hour}`,
  history: (token) => `history:${token}`,
};

export const HISTORY_LIMIT = 50;

/**
 * 通知记录的兜底 TTL。
 * ⚠️ 写 `notif:` 时即便调用方忘了传 ttlSeconds 也必须带 TTL，否则没人处理的通知
 * 会永久留在 KV 里。所以「不传 TTL」= 7 天，而不是「永不过期」。
 */
export const DEFAULT_NOTIF_TTL_SECONDS = 7 * 86400;

/** KV 的 expirationTtl 最小 60 秒，低于它会被 Cloudflare 拒绝。 */
function ttlOption(ttlSeconds) {
  if (!ttlSeconds || ttlSeconds <= 0) return {};
  return { expirationTtl: Math.max(60, Math.floor(ttlSeconds)) };
}

export class KVStore {
  constructor(kv) {
    if (!kv) throw new Error('KV namespace binding SCAN_KV is missing');
    this.kv = kv;
  }

  async #getJson(key) {
    const raw = await this.kv.get(key);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  // ── 车主 ──────────────────────────────────────────
  async getOwner(token) {
    if (!token) return null;
    return this.#getJson(KEYS.owner(token));
  }

  async setOwner(token, owner) {
    await this.kv.put(KEYS.owner(token), JSON.stringify(owner));
  }

  async getOwnerByBarkKey(barkKey) {
    const token = await this.kv.get(KEYS.ownerByBark(barkKey));
    return token ? this.getOwner(token) : null;
  }

  async setOwnerByBarkKey(barkKey, token) {
    await this.kv.put(KEYS.ownerByBark(barkKey), token);
  }

  /** 改 Bark Key / 删除车主时要动的索引。 */
  async deleteOwnerByBarkKey(barkKey) {
    if (barkKey) await this.kv.delete(KEYS.ownerByBark(barkKey));
  }

  async deleteOwner(token) {
    await this.kv.delete(KEYS.owner(token));
  }

  // ── 二维码（scan） ─────────────────────────────────
  async getScan(scanId) {
    if (!scanId) return null;
    return this.#getJson(KEYS.scan(scanId));
  }

  async setScan(scanId, data) {
    await this.kv.put(KEYS.scan(scanId), JSON.stringify(data));
  }

  async deleteScan(scanId) {
    await this.kv.delete(KEYS.scan(scanId));
  }

  // ── 通知 ──────────────────────────────────────────
  async getNotification(id) {
    if (!id) return null;
    return this.#getJson(KEYS.notif(id));
  }

  /** 写通知记录。ttlSeconds 缺省 = DEFAULT_NOTIF_TTL_SECONDS（7 天）。 */
  async setNotification(id, data, ttlSeconds = DEFAULT_NOTIF_TTL_SECONDS) {
    await this.kv.put(KEYS.notif(id), JSON.stringify(data), ttlOption(ttlSeconds));
  }

  async getNotificationByKey(confirmKey) {
    const id = await this.kv.get(KEYS.notifKey(confirmKey));
    return id ? this.getNotification(id) : null;
  }

  async setNotificationKey(confirmKey, id, ttlSeconds) {
    await this.kv.put(KEYS.notifKey(confirmKey), String(id), ttlOption(ttlSeconds));
  }

  // 车主「删除我的数据」用：通知记录与确认 key 索引一起清掉
  async deleteNotification(id) {
    await this.kv.delete(KEYS.notif(id));
  }

  async deleteNotificationKey(confirmKey) {
    await this.kv.delete(KEYS.notifKey(confirmKey));
  }

  /** 当天已送达条数 —— 直接数 history（省掉一个 rate: 计数键的每次写入）。 */
  async countDeliveredSince(token, sinceMs) {
    const list = await this.getHistory(token);
    return list.filter((e) => e.success === 1 && Date.parse(e.pushed_at) >= sinceMs).length;
  }

  // ── 限流计数 ─────────────────────────────────────
  /** IP 限流记录：{h: 小时桶, n: 本小时发送次数, cd: {<token>: 冷却截止毫秒}}。 */
  async getIpRate(ip) {
    const rec = await this.#getJson(KEYS.ipRate(ip));
    if (!rec || typeof rec !== 'object') return { h: '', n: 0, cd: {} };
    return {
      h: typeof rec.h === 'string' ? rec.h : '',
      n: Number.isFinite(rec.n) ? rec.n : 0,
      cd: rec.cd && typeof rec.cd === 'object' && !Array.isArray(rec.cd) ? rec.cd : {},
    };
  }

  async setIpRate(ip, rec, ttlSeconds = 2 * 3600) {
    await this.kv.put(KEYS.ipRate(ip), JSON.stringify(rec), ttlOption(ttlSeconds));
  }

  /** 通用桶计数（注册限流用）：rl:<bucket>:<ip>:<hour>，2 小时自然过期。 */
  async getBucketCount(bucket, ip, hour) {
    const val = await this.kv.get(KEYS.bucket(bucket, ip, hour));
    return val ? Number.parseInt(val, 10) || 0 : 0;
  }

  async incrBucketCount(bucket, ip, hour, ttlSeconds = 2 * 3600) {
    const key = KEYS.bucket(bucket, ip, hour);
    const val = await this.kv.get(key);
    const next = (val ? Number.parseInt(val, 10) || 0 : 0) + 1;
    await this.kv.put(key, String(next), ttlOption(ttlSeconds));
    return next;
  }

  // ── 历史 ──────────────────────────────────────────
  async getHistory(token) {
    const list = await this.#getJson(KEYS.history(token));
    return Array.isArray(list) ? list : [];
  }

  async appendHistory(token, entry) {
    const list = await this.getHistory(token);
    list.unshift(entry);
    if (list.length > HISTORY_LIMIT) list.length = HISTORY_LIMIT;
    await this.kv.put(KEYS.history(token), JSON.stringify(list));
  }

  /**
   * 确认 / 拒绝之后把历史里那一条的状态改过来。
   *
   * 历史行原来是「推送那一刻」的快照（status 恒为 pending / failed），车主确认之后
   * 自己的历史里还写着「待确认」—— 管理页把列表摆出来之前必须先补这一步，
   * 否则车主看着自己的列表会以为没人理他。
   */
  async updateHistoryStatus(token, id, status) {
    const list = await this.getHistory(token);
    const item = list.find((r) => r && r.id === id);
    if (!item) return false;
    if (item.status === status) return true;
    item.status = status;
    await this.kv.put(KEYS.history(token), JSON.stringify(list));
    return true;
  }

  async deleteHistory(token) {
    await this.kv.delete(KEYS.history(token));
  }
}

/** 供测试使用的内存 KV（行为对齐 Cloudflare KV：get→string|null，put 支持 expirationTtl）。 */
export class MemoryKV {
  constructor(nowFn = () => Date.now()) {
    this.map = new Map();
    this.now = nowFn;
  }

  async get(key) {
    const item = this.map.get(key);
    if (!item) return null;
    if (item.expiresAt && item.expiresAt <= this.now()) {
      this.map.delete(key);
      return null;
    }
    return item.value;
  }

  async put(key, value, opts = {}) {
    const ttl = opts && opts.expirationTtl ? opts.expirationTtl * 1000 : 0;
    this.map.set(key, { value: String(value), expiresAt: ttl ? this.now() + ttl : 0 });
  }

  async delete(key) {
    this.map.delete(key);
  }

  keys() {
    return [...this.map.keys()];
  }
}
