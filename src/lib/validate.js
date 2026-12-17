/**
 * 输入校验与归一化。
 *
 * 校验全部在服务端做（前端校验只是体验，不能当防线）：bark_key 格式、
 * webhook 必须 https、车牌正则 + 数量上限、message 长度、坐标范围。每次都有单测。
 */

import { parseHm, formatHm, MUTE_DEFAULT } from './mute.js';

export const VALID_SCENARIOS = new Set([
  '小区', '商场', '路边', '停车场出口', '地下车库', '医院/学校', '景区', '加油站', '其他',
]);

export const SCENARIO_DEFAULT_URGENCY = {
  小区: 'low',
  商场: 'low',
  路边: 'high',
  停车场出口: 'critical',
  地下车库: 'low',
  '医院/学校': 'critical',
  景区: 'low',
  加油站: 'high',
  其他: 'low',
};

/** 推送声音档位（前端 urgency 按钮的取值就是这三档） */
export const SOUNDS = {
  critical: { sound: 'alarm', icon: '🔴' },
  high: { sound: 'anticipate', icon: '🟡' },
  // 四档必须听得出区别：原来 warning 和 low 都是 static，等于只有两档
  warning: { sound: 'bell', icon: '🟢' },
  low: { sound: 'static', icon: '⚪' },
  default: { sound: 'static', icon: '🔔' },
};

export const URGENCY_LEVELS = new Set(Object.keys(SOUNDS));

// 内地车牌：省份简称 + 发牌机关字母 + 5~6 位（新能源 6 位）
export const MAINLAND_PLATE_RE = /^[京津沪渝冀豫云辽黑湘皖鲁新苏浙赣鄂桂甘晋蒙陕吉闽贵粤青藏川宁琼][A-Z][A-Z0-9]{4,6}$/;
// 港澳入出内地车辆（港车北上 / 澳车北上）：粤Z + 4 位 + 港 / 澳
export const CROSS_BORDER_PLATE_RE = /^粤Z[A-Z0-9]{4}[港澳]$/;
// 香港本地车牌：2 位字母 + 1~4 位数字（如 AB1234）
export const HK_PLATE_RE = /^[A-Z]{2}[0-9]{1,4}$/;
// 澳门本地车牌：M + 字母 + 4 位数字（如 MA1234）
export const MO_PLATE_RE = /^M[A-Z][0-9]{4}$/;
export const PLATE_RES = [MAINLAND_PLATE_RE, CROSS_BORDER_PLATE_RE, HK_PLATE_RE, MO_PLATE_RE];
/** 兼容旧引用（内地车牌正则）。 */
export const PLATE_RE = MAINLAND_PLATE_RE;

/** 是否合法车牌：内地 / 港澳入出内地（粤Z…港/澳）/ 香港本地 / 澳门本地。 */
export function isValidPlate(plate) {
  return PLATE_RES.some((re) => re.test(plate));
}

export const BARK_KEY_RE = /^[A-Za-z0-9_-]{6,64}$/;

export function normalizePlate(raw) {
  return String(raw ?? '').toUpperCase().replace(/[\s.·\-_]/g, '');
}

/** 车主可能直接粘贴 `https://api.day.app/xxxx`，这里抽出 key 部分。 */
export function normalizeBarkKey(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) {
    const parts = value.split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  }
  return value;
}

function stripControl(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

export function sanitizeText(raw, maxLen) {
  const text = stripControl(raw);
  return text.length > maxLen ? text.slice(0, maxLen) : text;
}

/**
 * 静音时段（夜间免打扰）的**形状**校验：只认 HH:MM，不接受任意字符串。
 * 时间留空 → 用默认窗口；起止相同 → 拒绝（否则「到底要不要静音」两义）。
 * 这里不判断「现在是否在窗口内」（那是 lib/mute.js 的事）。
 */
export function validateMute(body) {
  const rawEnabled = body?.mute_enabled;
  const enabled =
    rawEnabled === true || rawEnabled === 'true' || rawEnabled === 1 || rawEnabled === '1';
  const startText = sanitizeText(body?.mute_start ?? '', 8) || MUTE_DEFAULT.start;
  const endText = sanitizeText(body?.mute_end ?? '', 8) || MUTE_DEFAULT.end;
  const start = parseHm(startText);
  const end = parseHm(endText);
  if (start === null) {
    return { ok: false, error: `静音开始时间格式不对（要 HH:MM，例如 ${MUTE_DEFAULT.start}）` };
  }
  if (end === null) {
    return { ok: false, error: `静音结束时间格式不对（要 HH:MM，例如 ${MUTE_DEFAULT.end}）` };
  }
  if (start === end) return { ok: false, error: '静音的开始和结束不能是同一时刻' };
  return {
    ok: true,
    value: { mute_enabled: enabled, mute_start: formatHm(start), mute_end: formatHm(end) },
  };
}

export function validateRegister(body, cfg) {
  // 名字会进推送文案、二维码徽标、确认页 —— 一律去掉尖括号/引号/反引号，
  // 这样即使前端哪天误用 innerHTML 也不会被注入。
  const name = sanitizeText(body?.name, 24).replace(/[<>"'`]/g, '');
  if (!name) return { ok: false, error: '请填写称呼（1~24 个字）' };

  const bark_key = normalizeBarkKey(body?.bark_key ?? body?.barkKey);
  const webhook_url = sanitizeText(body?.webhook_url, 300);

  if (!bark_key && !webhook_url) {
    return { ok: false, error: '需要一个通知渠道：Bark Key 或 Webhook 地址（至少填一个）' };
  }
  if (bark_key && !BARK_KEY_RE.test(bark_key)) {
    return { ok: false, error: 'Bark Key 格式不对（6~64 位字母数字）' };
  }
  if (webhook_url) {
    let parsed;
    try {
      parsed = new URL(webhook_url);
    } catch {
      return { ok: false, error: 'Webhook 地址不是合法 URL' };
    }
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: 'Webhook 地址必须是 https' };
    }
  }

  const rawPlates = Array.isArray(body?.license_plates) ? body.license_plates : [];
  if (rawPlates.length === 0) return { ok: false, error: '请至少填写一个车牌号' };
  const plates = [...new Set(rawPlates.map(normalizePlate).filter(Boolean))];
  if (plates.length > cfg.maxPlates) {
    return { ok: false, error: `最多绑定 ${cfg.maxPlates} 个车牌` };
  }
  for (const plate of plates) {
    if (!isValidPlate(plate)) return { ok: false, error: `车牌格式不对：${plate}` };
  }

  // 静音时段（可选）：不填就是「关闭 + 默认窗口」，不填不该报错
  const mute = validateMute(body);
  if (!mute.ok) return { ok: false, error: mute.error };

  return { ok: true, value: { name, bark_key, webhook_url, plates, ...mute.value } };
}

/**
 * 车主自助修改：把 patch 合并进现有记录，再走一遍 validateRegister ——
 * 规则只有一处，注册能过的修改才能过（不会出现「改的时候能存坏数据」）。
 */
export function validateOwnerUpdate(owner, body, cfg) {
  const has = (key) => body && Object.prototype.hasOwnProperty.call(body, key);
  const merged = {
    name: has('name') ? body.name : owner?.name,
    bark_key: has('bark_key') ? body.bark_key : owner?.bark_key,
    webhook_url: has('webhook_url') ? body.webhook_url : owner?.webhook_url,
    license_plates: has('license_plates') ? body.license_plates : owner?.license_plates,
    // 静音时段：局部更新 —— 没传的字段沿用车主当前设置（不能因为改个称呼就把静音关掉）
    mute_enabled: has('mute_enabled') ? body.mute_enabled : owner?.mute_enabled,
    mute_start: has('mute_start') ? body.mute_start : owner?.mute_start,
    mute_end: has('mute_end') ? body.mute_end : owner?.mute_end,
  };
  return validateRegister(merged, cfg);
}

export function validateNotify(body, cfg) {
  const scenario = sanitizeText(body?.scenario, 20);
  if (!VALID_SCENARIOS.has(scenario)) {
    return { ok: false, error: '无效场景，请从预设选项中选择' };
  }

  const urgencyRaw = sanitizeText(body?.urgency, 12);
  const urgency = URGENCY_LEVELS.has(urgencyRaw)
    ? urgencyRaw
    : SCENARIO_DEFAULT_URGENCY[scenario] || 'low';

  const message = sanitizeText(body?.message, 120);

  const carPlateRaw = normalizePlate(body?.car_plate ?? '');
  const car_plate = carPlateRaw && isValidPlate(carPlateRaw) ? carPlateRaw : '';

  const lat = Number(body?.user_lat ?? 0);
  const lon = Number(body?.user_lon ?? 0);
  const latOk = Number.isFinite(lat) && Math.abs(lat) <= 90 && lat !== 0;
  const lonOk = Number.isFinite(lon) && Math.abs(lon) <= 180 && lon !== 0;

  return {
    ok: true,
    value: {
      scenario,
      urgency,
      message,
      car_plate,
      // 坐标要不就是一整组，要不就都没有（只给一半视为没有定位）
      hasLocation: latOk && lonOk,
      user_lat: latOk && lonOk ? lat : 0,
      user_lon: latOk && lonOk ? lon : 0,
      maxPlates: cfg.maxPlates,
    },
  };
}
