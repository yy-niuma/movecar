/**
 * KV 访问层。
 *
 * key 前缀就是数据契约，改它等于数据迁移，动之前先看这份清单：
 *   owner:<token>                  —— 车主记录（JSON）
 *   owner_bark:<barkKey>           —— Bark Key → token 索引
 *   owner_plate:<plate>            —— 车牌 → token 索引（防同一车牌被重复注册）
 *   scan:<scanId>                  —— 二维码 → 车主
 *   notif:<id>                     —— 通知记录（带 TTL）
 *   notif_key:<confirmKey>         —— 确认 key → 通知 id
 *   rate:<token>:<YYYY-MM-DD>      —— 车主当天已送达次数
 *   rl:hour:<ip>:<YYYY-MM-DDTHH>   —— 请求方 IP 每小时的发送次数
 *   rl:cd:<ip>:<token>             —— 请求方对同一车主的冷却截止时间
 *   rl:reg:<ip>:<hour>             —— 每个 IP 每小时的注册次数（注册限流）
 *   history:<token>                —— 车主最近 50 条通知摘要
 */

export const KEYS = {
  owner: (token) => `owner:${token}`,
  ownerByBark: (barkKey) => `owner_bark:${barkKey}`,
  ownerByPlate: (plate) => `owner_plate:${plate}`,
  scan: (scanId) => `scan:${scanId}`,
  notif: (id) => `notif:${id}`,
  notifKey: (key) => `notif_key:${key}`,
  rate: (token, day) => `rate:${token}:${day}`,
  hourly: (ip, hour) => `rl:hour:${ip}:${hour}`,
  cooldown: (ip, token) => `rl:cd:${ip}:${token}`,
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

  /** 车牌 → 车主（车牌唯一，重复注册在这里被拒）。 */
  async getOwnerByPlate(plate) {
    const token = await this.kv.get(KEYS.ownerByPlate(plate));
    return token ? this.getOwner(token) : null;
  }

  /** 写车牌索引。 */
  async setOwnerPlate(plate, token) {
    await this.kv.put(KEYS.ownerByPlate(plate), token);
  }

  // ── 二维码（scan） ─────────────────────────────────
  async getScan(scanId) {
    if (!scanId) return null;
    return this.#getJson(KEYS.scan(scanId));
  }

  async setScan(scanId, data) {
    await this.kv.put(KEYS.scan(scanId), JSON.stringify(data));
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

  // ── 计数与限流 ─────────────────────────────────────
  async getDailyCount(token, day) {
    const val = await this.kv.get(KEYS.rate(token, day));
    return val ? Number.parseInt(val, 10) || 0 : 0;
  }

  async incrDailyCount(token, day) {
    const key = KEYS.rate(token, day);
    const val = await this.kv.get(key);
    const next = (val ? Number.parseInt(val, 10) || 0 : 0) + 1;
    // 48h TTL：跨天后自然过期，不用清理任务
    await this.kv.put(key, String(next), ttlOption(48 * 3600));
    return next;
  }

  async getHourlyCount(ip, hour) {
    const val = await this.kv.get(KEYS.hourly(ip, hour));
    return val ? Number.parseInt(val, 10) || 0 : 0;
  }

  async incrHourlyCount(ip, hour) {
    const key = KEYS.hourly(ip, hour);
    const val = await this.kv.get(key);
    const next = (val ? Number.parseInt(val, 10) || 0 : 0) + 1;
    await this.kv.put(key, String(next), ttlOption(2 * 3600));
    return next;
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

  async getCooldownUntil(ip, token) {
    const val = await this.kv.get(KEYS.cooldown(ip, token));
    return val ? Number.parseInt(val, 10) || 0 : 0;
  }

  async setCooldownUntil(ip, token, untilMs, ttlSeconds) {
    await this.kv.put(KEYS.cooldown(ip, token), String(untilMs), ttlOption(ttlSeconds));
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
