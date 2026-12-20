/**
 * 轻量多语言（简体 / 繁體 / English）—— 只有字典 + 文本节点替换，不引第三方库。
 *
 * 工作方式：字典的 key 就是页面上的**简体原文**，所以 HTML 不需要加 data-i18n 属性：
 * 加载后用 TreeWalker 扫一遍文本节点 / placeholder / title，命中字典就替换。
 * 原文存在 WeakMap 里，所以随时可以切回简体（不是在有道翻译结果上再翻一次）。
 *
 * 语言选择优先级：?lang=xx → localStorage['movecar.lang'] → navigator.languages → zh
 *
 * 挂在 window.MoveCarI18n：{ lang, t(key), setLang(code), apply(), DICT, normalize(tag), translateText(text, lang) }
 * 动态插入的文案（JS 里拼的提示）在插完 DOM 后调 MoveCarI18n.apply() 就会一起翻。
 */
(function () {
  // ── 字典 ──────────────────────────────────────────
  const ZH_HANT = {
    // register.html
    '车主注册': '車主註冊',
    '绑定车牌与 Bark Key，生成挪车二维码': '綁定車牌與 Bark Key，生成挪車二維碼',
    '如何获取 Bark Key？': '如何取得 Bark Key？',
    '在 iPhone 下载': '在 iPhone 下載',
    '打开 Bark → 点击底部': '打開 Bark → 點擊底部',
    '发送': '傳送',
    '→ 复制地址栏中的 Key': '→ 複製網址列中的 Key',
    'Key 格式类似：': 'Key 格式類似：',
    '将整个地址填入下方表单即可': '將整段網址填入下方表單即可',
    '您的称呼': '您的稱呼',
    '车牌号（可添加多辆）': '車牌號碼（可新增多輛）',
    '+ 添加车辆': '+ 新增車輛',
    'Bark Key（iOS 推送）': 'Bark Key（iOS 推播）',
    'iPhone 车主填这个。整条地址粘贴进来就行（程序会自动取出设备码）。':
      'iPhone 車主填這個。整段網址貼上即可（程式會自動取出裝置碼）。',
    'Webhook 地址（可选 · 安卓也能收）': 'Webhook 網址（選填 · Android 也能收）',
    'Bark 和 Webhook 至少填一个。安卓手机没有 Bark，可以填任意接受 JSON POST 的 https 地址。':
      'Bark 與 Webhook 至少填一個。Android 手機沒有 Bark，可以填任何接受 JSON POST 的 https 網址。',
    '注册并生成二维码': '註冊並生成二維碼',
    '注册成功！': '註冊成功！',
    '您的 Token（请妥善保存）': '您的 Token（請妥善保存）',
    '生成/下载二维码': '生成/下載二維碼',
    '复制 Token': '複製 Token',
    '将二维码打印后放在车窗处': '將二維碼列印後放在車窗',
    '有人扫码即可一键通知您挪车': '有人掃碼即可一鍵通知您挪車',
    '← 重新注册': '← 重新註冊',
    '隐私说明：我们存了什么、存多久': '隱私說明：我們存了什麼、存多久',
    // register.html 的 placeholder
    '如：张先生 / 李女士': '如：張先生 / 李女士',
    '粘贴 Bark 地址': '貼上 Bark 網址',
    // confirm.html
    '加载中...': '載入中...',
    '有人需要您挪车': '有人需要您挪車',
    '请确认是否能够挪车': '請確認是否能夠挪車',
    '被挡车牌': '被擋車牌',
    '场景': '情境',
    '确认挪车': '確認挪車',
    '拒绝': '拒絕',
    '感谢您的配合': '感謝您的配合',
    '链接已失效': '連結已失效',
    '此确认链接已过期或不存在': '此確認連結已過期或不存在',
    '处理中...': '處理中...',
    '已确认': '已確認',
    '已拒绝': '已拒絕',
    '对方已收到拒绝通知': '對方已收到拒絕通知',
    '确认成功': '確認成功',
    '已通知对方，请尽快挪车': '已通知對方，請盡快挪車',
    '操作失败': '操作失敗',
    '操作失败，请稍后重试': '操作失敗，請稍後重試',
    '确定要拒绝吗？对方将收到拒绝通知。': '確定要拒絕嗎？對方將收到拒絕通知。',
    // manage.html —— 夜间免打扰（静音时段）
    '开启夜间免打扰（静音时段）': '開啟夜間免打擾（靜音時段）',
    '开始时间': '開始時間',
    '结束时间': '結束時間',
    '时段内默认不推送；扫码页会告知对方「车主已开启免打扰」，并给一个「仍然立即通知」按钮可紧急穿透（穿透的推送标题带 🌙 标记）。按北京时间（UTC+8）计算，支持跨零点，例如 23:00 → 07:00。':
      '時段內預設不推播；掃碼頁會告知對方「車主已開啟免打擾」，並給一個「仍然立即通知」按鈕可緊急穿透（穿透的推播標題帶 🌙 標記）。按北京時間（UTC+8）計算，支援跨零點，例如 23:00 → 07:00。',
    // confirm.html —— 紧急度 / 提交时间 / 对方位置
    '紧急程度': '緊急程度',
    '提交时间': '提交時間',
    '对方位置': '對方位置',
    '未提供位置': '未提供位置',
    '查看地图': '查看地圖',
    '紧急': '緊急',
    '重要': '重要',
    '轻微': '輕微',
    // manage.html —— 最近通知列表
    '最近通知': '最近通知',
    '还没有通知记录': '還沒有通知記錄',
    '待确认': '待確認',
    '未送达': '未送達',
    '最多保留最近 50 条。用来核对「谁找过我、我确认了没」。':
      '最多保留最近 50 條。用來核對「誰找過我、我確認了沒」。',
    // ── index.html / qr.html / print.html / app.js / common.js（批次 K：扫码落地页多语言） ──
    '扫码挪车':
      '掃碼挪車',
    '车主，这里有人需要挪车':
      '車主，這裡有人需要挪車',
    '扫码一键通知，无需拨打电话':
      '掃碼一鍵通知，無需撥打電話',
    '请选择情况':
      '請選擇情況',
    '小区':
      '小區',
    '商场':
      '商場',
    '路边':
      '路邊',
    '出口':
      '出口',
    '车库':
      '車庫',
    '医院/学校':
      '醫院/學校',
    '景区':
      '景區',
    '加油站':
      '加油站',
    '其他':
      '其他',
    '堵住出口等紧急情况':
      '堵住出口等緊急情況',
    '影响他人停车':
      '影響他人停車',
    '轻微挡道':
      '輕微擋道',
    '您的位置':
      '您的位置',
    '可选 · 会告诉车主':
      '選填 · 會告訴車主',
    '获取当前位置':
      '取得目前位置',
    '不填也能通知，只是要在 30 秒后才发送':
      '不填也能通知，只是要在 30 秒後才發送',
    '可不填':
      '可不填',
    '请点击格子输入车牌号':
      '請點格子輸入車牌號',
    '情况说明':
      '情況說明',
    '必选':
      '必選',
    '堵住出口了，麻烦挪车':
      '堵住出口了，麻煩挪車',
    '占用我的车位了':
      '佔用我的車位了',
    '挡住去路了':
      '擋住去路了',
    '临时挡道，请配合':
      '臨時擋道，請配合',
    '通知车主挪车':
      '通知車主挪車',
    '仍然立即通知（越过免打扰）':
      '仍然立即通知（越過免打擾）',
    '已通知车主':
      '已通知車主',
    '车主已收到推送通知，请稍候片刻':
      '車主已收到推播通知，請稍候片刻',
    '返回':
      '返回',
    '等待发送':
      '等待發送',
    '为防止恶意骚扰，需等待 30 秒后才能发送通知':
      '為防止惡意騷擾，需等待 30 秒後才能發送通知',
    '秒后可发送':
      '秒後可發送',
    '立即通知车主':
      '立即通知車主',
    '返回修改':
      '返回修改',
    '车主暂时无法挪车':
      '車主暫時無法挪車',
    '车主回复暂时不便。若确实被挡住出不来，可以再提醒一次。':
      '車主回覆暫時不便。若確實被擋住出不來，可以再提醒一次。',
    '再提醒车主一次':
      '再提醒車主一次',
    '车主已确认':
      '車主已確認',
    '车主会尽快挪车，请稍候':
      '車主會盡快挪車，請稍候',
    '车主位置：':
      '車主位置：',
    '在地图上查看':
      '在地圖上查看',
    '仅对中国大陆用户开放':
      '僅對中國大陸用戶開放',
    '抱歉，本服务仅对中国大陆用户开放。':
      '抱歉，本服務僅對中國大陸用戶開放。',
    '请在大陆地区访问使用。':
      '請在大陸地區訪問使用。',
    '重试':
      '重試',
    '发送中...':
      '傳送中...',
    '省份':
      '省份',
    '字母':
      '字母',
    '数字':
      '數字',
    '收起':
      '收起',
    '删除':
      '刪除',
    '完成':
      '完成',
    '省':
      '省',
    '字':
      '字',
    '车牌虚拟键盘':
      '車牌虛擬鍵盤',
    '车牌号，点击格子输入':
      '車牌號，點格子輸入',
    '正在等车主确认…':
      '正在等車主確認…',
    '等待发送...':
      '等待發送...',
    '正在等待...':
      '正在等待...',
    '可以发送了':
      '可以發送了',
    '已等待足够时间，现在可以发送通知':
      '已等待足夠時間，現在可以發送通知',
    '已等待足够时间，请点击下方按钮通知车主':
      '已等待足夠時間，請點下方按鈕通知車主',
    '等待车主确认...':
      '等待車主確認...',
    '请稍候，车主确认后会通知您':
      '請稍候，車主確認後會通知您',
    '已再次提醒车主':
      '已再次提醒車主',
    '发送失败：':
      '發送失敗：',
    '请稍后重试':
      '請稍後重試',
    '网络错误，请稍后重试':
      '網路錯誤，請稍後重試',
    '发送超时，请重试':
      '發送超時，請重試',
    '通知发送失败':
      '通知發送失敗',
    '，请稍后重试':
      '，請稍後重試',
    '请选择情况说明':
      '請選擇情況說明',
    '车牌号还没填完（不填也能通知；要清空请点键盘上的「删除」）':
      '車牌號還沒填完（不填也能通知；要清空請點鍵盤上的「刪除」）',
    '浏览器不支持定位功能':
      '瀏覽器不支援定位功能',
    '正在获取位置...':
      '正在取得位置...',
    '位置已获取':
      '位置已取得',
    '重新获取位置':
      '重新取得位置',
    '定位超时了，可以重试；不填定位也能通知，只是要等 30 秒后发送':
      '定位逾時了，可以重試；不填定位也能通知，只是要等 30 秒後發送',
    '拿不到位置（未授权或定位不可用）；不填定位也能通知，只是要等 30 秒后发送':
      '拿不到位置（未授權或定位不可用）；不填定位也能通知，只是要等 30 秒後發送',
    '二维码已失效，请联系车主。':
      '二維碼已失效，請聯絡車主。',
    '无效的二维码，请重新扫描。':
      '無效的二維碼，請重新掃描。',
    '车主已开启夜间免打扰，本次没有推送。':
      '車主已開啟夜間免打擾，本次沒有推播。',
    '提醒中...':
      '提醒中...',
    '🔔 再提醒车主一次':
      '🔔 再提醒車主一次',
    '🔔 立即通知车主':
      '🔔 立即通知車主',
    '暂时不能再提醒了':
      '暫時不能再提醒了',
    '提醒失败，请稍后重试':
      '提醒失敗，請稍後重試',
    '还剩 {n} 秒...':
      '還剩 {n} 秒...',
    '已填写 {n} 位':
      '已填寫 {n} 位',
    '车牌：':
      '車牌：',
    '⏱️ {n}分钟后可再次提交':
      '⏱️ {n} 分鐘後可再次提交',
    '车主设备未响应（推送超时）':
      '車主裝置未回應（推播逾時）',
    '车主没有可用的推送渠道':
      '車主沒有可用的推播管道',
    '推送渠道网络异常':
      '推播管道網路異常',
    '推送服务暂时出错（{code}）':
      '推播服務暫時出錯（{code}）',
    '推送渠道拒收（{code}，车主可能换了 Key）':
      '推播管道拒收（{code}，車主可能換了 Key）',
    '推送失败':
      '推播失敗',
    '生成挪车二维码':
      '產生挪車二維碼',
    '输入 Scan ID 或 Token，生成专属挪车码':
      '輸入 Scan ID 或 Token，產生專屬挪車碼',
    'Scan ID 或 Token':
      'Scan ID 或 Token',
    '粘贴 Token 或 Scan ID':
      '貼上 Token 或 Scan ID',
    '生成二维码':
      '產生二維碼',
    '下载二维码':
      '下載二維碼',
    '打印':
      '列印',
    '复制链接':
      '複製連結',
    '使用说明':
      '使用說明',
    '下载或打印':
      '下載或列印',
    '二维码，贴在车窗内侧':
      '二維碼，貼在車窗內側',
    '有人需要您挪车时，':
      '有人需要您挪車時，',
    '扫码':
      '掃碼',
    '选择情况并留言':
      '選擇情況並留言',
    '您会收到':
      '您會收到',
    'Bark 推送':
      'Bark 推播',
    '，显示挪车位置和原因':
      '，顯示挪車位置和原因',
    '文明停车，方便你我他':
      '文明停車，方便你我他',
    '还没有挪车码？去注册 →':
      '還沒有挪車碼？去註冊 →',
    '二维码 - 扫码挪车':
      '二維碼 - 掃碼挪車',
    '打印挪车码':
      '列印挪車碼',
    '打印挪车码 - 扫码挪车':
      '列印挪車碼 - 掃碼挪車',
    '尺寸用毫米排版，打印时不要勾选「适应页面」（缩放 100%）才是真实大小。':
      '尺寸用毫米編排，列印時不要勾選「適應頁面」（縮放 100%）才是真實大小。',
    '贴在车窗内侧：印刷面朝车外，从外面看方向是正的，不需要镜像。':
      '貼在車窗內側：印刷面朝外，從外面看方向是正的，不需要鏡像。',
    '二维码默认 Q 级纠错（遮挡 25% 仍可扫）；选圆点风格或中心图标会升到 H 级（30%）。四周留了静区，别往码上压字。':
      '二維碼預設 Q 級糾錯（遮擋 25% 仍可掃）；選圓點風格或中心圖標會升到 H 級（30%）。四周留了靜區，別往碼上壓字。',
    '版式':
      '版式',
    '配色':
      '配色',
    '二维码风格':
      '二維碼風格',
    '底纹':
      '底紋',
    '主标题':
      '主標題',
    '副标题':
      '副標題',
    '底部小字':
      '底部小字',
    '印上车主称呼':
      '印上車主稱呼',
    '加边框':
      '加邊框',
    '中心小车图标':
      '中心小車圖標',
    '下载 PNG（送打印店）':
      '下載 PNG（送列印店）',
    '预览':
      '預覽',
    '车窗小卡 60×80mm（推荐）':
      '車窗小卡 60×80mm（推薦）',
    '名片 90×54mm':
      '名片 90×54mm',
    '圆形贴 Ø50mm':
      '圓形貼 Ø50mm',
    'A4 九宫格（60×80mm × 9）':
      'A4 九宮格（60×80mm × 9）',
    'A4 名片拼版（90×54mm × 10）':
      'A4 名片拼版（90×54mm × 10）',
    '黑白（最省墨、对比最强）':
      '黑白（最省墨、對比最強）',
    '蓝色':
      '藍色',
    '绿色':
      '綠色',
    '橙色':
      '橙色',
    '青色':
      '青色',
    '紫色':
      '紫色',
    '经典方块（最稳）':
      '經典方塊（最穩）',
    '圆点（柔和，打印质量要求高）':
      '圓點（柔和，列印品質要求高）',
    '无':
      '無',
    '细点阵':
      '細點陣',
    '斜线':
      '斜線',
    '已导出 PNG：{w}×{h}mm（300dpi），请查看浏览器下载。':
      '已匯出 PNG：{w}×{h}mm（300dpi），請查看瀏覽器下載。',
    '导出失败：':
      '匯出失敗：',
    '渲染失败：':
      '渲染失敗：',
    '初始化失败：':
      '初始化失敗：',
    '缺少 scan_id / token —— 请先在「生成二维码」页面打开本页。':
      '缺少 scan_id / token —— 請先在「產生二維碼」頁面開啟本頁。',
    '二维码生成失败':
      '二維碼產生失敗',
    '⚠️ 已自动切到 H 级纠错（30%）：圆点 / 中心图标会占用容错余量。请用激光或高质量喷墨打印，别缩小、别糊。':
      '⚠️ 已自動切到 H 級糾錯（30%）：圓點 / 中心圖標會佔用容錯餘量。請用雷射或高品質噴墨列印，別縮小、別糊。',
    '请输入 Scan ID 或 Token':
      '請輸入 Scan ID 或 Token',
    '不存在？请前往注册':
      '不存在？請前往註冊',
    '先点「生成二维码」，再复制链接':
      '先點「產生二維碼」，再複製連結',
    '此浏览器不支持自动复制，请长按二维码下方链接手动选中复制':
      '此瀏覽器不支援自動複製，請長按二維碼下方連結手動選取複製',
    '复制失败（浏览器拒绝了剪贴板权限），请长按链接手动选中复制':
      '複製失敗（瀏覽器拒絕了剪貼簿權限），請長按連結手動選取複製',
    '已复制':
      '已複製',
    '挪车码':
      '挪車碼',
    '还没有 Token 可复制：先点「注册并生成二维码」':
      '還沒有 Token 可複製：先點「註冊並產生二維碼」',
    '此浏览器不支持自动复制，请长按 Token 手动选中复制':
      '此瀏覽器不支援自動複製，請長按 Token 手動選取複製',
    '复制失败（浏览器拒绝了剪贴板权限），请长按 Token 手动选中复制':
      '複製失敗（瀏覽器拒絕了剪貼簿權限），請長按 Token 手動選取複製',
    '车主自助管理':
      '車主自助管理',
    '车主管理 - 扫码挪车':
      '車主管理 - 掃碼挪車',
    '用注册时拿到的 Token 管理你的挪车牌 / 推送方式':
      '用註冊時拿到的 Token 管理你的挪車牌 / 推播方式',
    '粘贴你的 Token（注册成功时给的 16 位）':
      '貼上你的 Token（註冊成功時給的 16 位）',
    'Token 就是凭据，别发给别人 —— 拿到它的人可以改你的配置，也可以删掉你的数据。':
      'Token 就是憑據，別發給別人 —— 拿到它的人可以改你的配置，也可以刪掉你的資料。',
    '读取我的配置':
      '讀取我的配置',
    '留空就是不用 Bark；Bark 和 Webhook 至少要留一个。':
      '留空就是不用 Bark；Bark 和 Webhook 至少要留一個。',
    '车牌号（一行一个，最多 5 个）':
      '車牌號（一行一個，最多 5 個）',
    '支持内地蓝/绿牌、港澳入出内地（粤Z1234港 / 粤Z1234澳）、香港本地牌（AB1234）、澳门本地牌（MA1234）。':
      '支援內地藍/綠牌、港澳入出內地（粤Z1234港 / 粤Z1234澳）、香港本地牌（AB1234）、澳門本地牌（MA1234）。',
    '保存修改':
      '儲存修改',
    '保存中...':
      '儲存中...',
    '保存失败':
      '儲存失敗',
    '已保存':
      '已儲存',
    '删除中...':
      '刪除中...',
    '删除失败':
      '刪除失敗',
    '请先填 Token':
      '請先填 Token',
    '读取失败':
      '讀取失敗',
    '已读取你的配置':
      '已讀取你的配置',
    '打开二维码页':
      '開啟二維碼頁',
    '去打印挪车码':
      '去列印挪車碼',
    '确定删除？删除后二维码立即失效，且不可恢复。':
      '確定刪除？刪除後二維碼立即失效，且不可恢復。',
    '已删除 {n} 条通知记录，车主数据已清空':
      '已刪除 {n} 條通知記錄，車主資料已清空',
    '会立即删除：车主记录、Bark 索引、二维码（扫码直接失效）、通知历史，以及历史里还找得到的通知记录与确认链接。更早的通知记录会按 TTL 自然过期（最多 7 天）。':
      '會立即刪除：車主記錄、Bark 索引、二維碼（掃碼直接失效）、通知歷史，以及歷史裡還找得到的通知記錄與確認連結。更早的通知記錄會按 TTL 自然過期（最多 7 天）。',
    '删除后不可恢复':
      '刪除後不可恢復',
    '，要恢复只能重新注册。':
      '，要恢復只能重新註冊。',
    '我确认要删除这个 Token 的全部数据':
      '我確認要刪除這個 Token 的全部資料',
    '删除我的数据':
      '刪除我的資料',
    '删除此车牌':
      '刪除此車牌',
    '当前车牌：':
      '當前車牌：',
    '当前车牌：——':
      '當前車牌：——',
    '（新能源）':
      '（新能源）',
    '（汽油车）':
      '（汽油車）',
    '（港澳）':
      '（港澳）',
    '注册中...':
      '註冊中...',
    '注册失败':
      '註冊失敗',
    '请至少填写一个完整车牌号':
      '請至少填寫一個完整車牌號',
    '车牌格式错误：':
      '車牌格式錯誤：',
    '车牌还没填完：':
      '車牌還沒填完：',
    '发一条测试推送':
      '發一條測試推送',
    '测试推送太频繁，请稍后再试':
      '測試推送太頻繁，請稍後再試',
    '测试推送已发出':
      '測試推送已發出',
    '测试推送没发出去':
      '測試推送沒發出去',
    '未知原因':
      '未知原因',
    '测试推送已发出，去手机上看看（没收到就检查 Key 是否填对、Bark 是否允许通知）':
      '測試推送已發出，去手機上看看（沒收到就檢查 Key 是否填對、Bark 是否允許通知）',
    '测试推送没发出去：看看下面对应的原因':
      '測試推送沒發出去：看看下面對應的原因',
    '🚗 我到车边了':
      '🚗 我到車邊了',
    '✅ 已经挪走了':
      '✅ 已經挪走了',
    '已结束':
      '已結束',
    '谢谢配合，本次挪车提醒已关闭':
      '謝謝配合，本次挪車提醒已關閉',
    '正在告知车主...':
      '正在告知車主...',
    '已告知车主你到车边了':
      '已告知車主你到車邊了',
    '已经告知过车主了':
      '已經告知過車主了',
    '没通知到车主（推送渠道没通），可以先打电话':
      '沒通知到車主（推播管道沒通），可以先打電話',
    '正在结束...':
      '正在結束...',
    '没结束成功，请稍后再试':
      '沒結束成功，請稍後再試',
    '已挪走':
      '已挪走',
  };

  const EN = {
    // register.html
    '车主注册': 'Owner sign-up',
    '绑定车牌与 Bark Key，生成挪车二维码': 'Add your plate and Bark key to get your move-car QR code',
    '如何获取 Bark Key？': 'Where do I get a Bark key?',
    '在 iPhone 下载': 'Install',
    '打开 Bark → 点击底部': 'Open Bark → tap',
    '发送': 'Send',
    '→ 复制地址栏中的 Key': '→ copy the key from the address bar',
    'Key 格式类似：': 'The key looks like:',
    '将整个地址填入下方表单即可': 'Paste the whole address into the form below',
    '您的称呼': 'Your name',
    '车牌号（可添加多辆）': 'Licence plate(s) — several allowed',
    '+ 添加车辆': '+ Add vehicle',
    'Bark Key（iOS 推送）': 'Bark key (iOS push)',
    'iPhone 车主填这个。整条地址粘贴进来就行（程序会自动取出设备码）。':
      'iPhone owners: paste the whole URL — the device key is extracted for you.',
    'Webhook 地址（可选 · 安卓也能收）': 'Webhook URL (optional · works on Android)',
    'Bark 和 Webhook 至少填一个。安卓手机没有 Bark，可以填任意接受 JSON POST 的 https 地址。':
      'Fill in at least one. Android has no Bark — any https endpoint that accepts a JSON POST works.',
    '注册并生成二维码': 'Sign up and get my QR code',
    '注册成功！': "You're registered!",
    '您的 Token（请妥善保存）': 'Your token (keep it safe)',
    '生成/下载二维码': 'Get / download QR code',
    '复制 Token': 'Copy token',
    '将二维码打印后放在车窗处': 'Print the card and put it inside your window',
    '有人扫码即可一键通知您挪车': 'Anyone can scan it to notify you in one tap',
    '← 重新注册': '← Sign up again',
    '隐私说明：我们存了什么、存多久': 'Privacy: what we store and for how long',
    // placeholders
    '如：张先生 / 李女士': 'e.g. Mr Chan / Ms Lee',
    '粘贴 Bark 地址': 'Paste your Bark URL',
    // confirm.html
    '加载中...': 'Loading…',
    '有人需要您挪车': 'Someone needs you to move your car',
    '请确认是否能够挪车': 'Please confirm whether you can move it',
    '被挡车牌': 'Blocked plate',
    '场景': 'Situation',
    '确认挪车': "Yes, I'll move it",
    '拒绝': "Can't right now",
    '感谢您的配合': 'Thanks for helping out',
    '链接已失效': 'Link expired',
    '此确认链接已过期或不存在': 'This confirmation link is expired or unknown',
    '处理中...': 'Working…',
    '已确认': 'Confirmed',
    '已拒绝': 'Declined',
    '对方已收到拒绝通知': 'The other person has been told',
    '确认成功': 'Confirmed',
    '已通知对方，请尽快挪车': "They've been told — please move your car soon",
    '操作失败': 'Action failed',
    '操作失败，请稍后重试': 'Action failed, please try again',
    '确定要拒绝吗？对方将收到拒绝通知。': 'Decline? The other person will be notified.',
    // manage.html —— 夜间免打扰（静音时段）
    '开启夜间免打扰（静音时段）': 'Turn on quiet hours (do not disturb)',
    '开始时间': 'From',
    '结束时间': 'To',
    '时段内默认不推送；扫码页会告知对方「车主已开启免打扰」，并给一个「仍然立即通知」按钮可紧急穿透（穿透的推送标题带 🌙 标记）。按北京时间（UTC+8）计算，支持跨零点，例如 23:00 → 07:00。':
      "No push during these hours. The scan page tells the requester you're on quiet hours and offers a \"Notify anyway\" button to break through (that push has a 🌙 marker). Times are Beijing time (UTC+8); a window may cross midnight, e.g. 23:00 → 07:00.",
    // confirm.html —— urgency / submitted at / requester location
    '紧急程度': 'Urgency',
    '提交时间': 'Submitted at',
    '对方位置': 'Their location',
    '未提供位置': 'Not shared',
    '查看地图': 'Open in map',
    '紧急': 'Urgent',
    '重要': 'Important',
    '轻微': 'Minor',
    // manage.html —— recent alerts
    '最近通知': 'Recent alerts',
    '还没有通知记录': 'No alerts yet',
    '待确认': 'Pending',
    '未送达': 'Not delivered',
    '最多保留最近 50 条。用来核对「谁找过我、我确认了没」。':
      'The 50 most recent alerts are kept. Useful to check who pinged you and whether you answered.',
    // ── index.html / qr.html / print.html / app.js / common.js (batch K: landing pages i18n) ──
    '扫码挪车': 'MoveCar',
    '车主，这里有人需要挪车': 'Hello — someone needs you to move your car',
    '扫码一键通知，无需拨打电话': 'Scan to notify — no phone call needed',
    '请选择情况': "What's the situation?",
    '小区': 'Residential',
    '商场': 'Mall',
    '路边': 'Roadside',
    '出口': 'Exit',
    '车库': 'Garage',
    '医院/学校': 'Hospital / School',
    '景区': 'Attraction',
    '加油站': 'Gas station',
    '其他': 'Other',
    '堵住出口等紧急情况': 'Blocking an exit, urgent',
    '影响他人停车': "Blocking someone's parking",
    '轻微挡道': 'Slight obstruction',
    '您的位置': 'Your location',
    '可选 · 会告诉车主': 'Optional · shared with the owner',
    '获取当前位置': 'Get current location',
    '不填也能通知，只是要在 30 秒后才发送': 'Works without it — the alert is just sent 30 seconds later',
    '可不填': 'Optional',
    '请点击格子输入车牌号': 'Tap the boxes to type the plate',
    '情况说明': "What's going on",
    '必选': 'Required',
    '堵住出口了，麻烦挪车': 'Blocking the exit — please move',
    '占用我的车位了': "You're in my parking spot",
    '挡住去路了': 'Blocking the way',
    '临时挡道，请配合': 'Parked briefly — please help',
    '通知车主挪车': 'Notify the owner',
    '仍然立即通知（越过免打扰）': 'Notify anyway (skip quiet hours)',
    '已通知车主': 'Owner notified',
    '车主已收到推送通知，请稍候片刻': 'The owner got the alert — hang tight',
    '返回': 'Back',
    '等待发送': 'Waiting to send',
    '为防止恶意骚扰，需等待 30 秒后才能发送通知': 'To prevent spam, alerts can only be sent after 30 seconds',
    '秒后可发送': 's until you can send',
    '立即通知车主': 'Notify now',
    '返回修改': 'Edit',
    '车主暂时无法挪车': "The owner can't move right now",
    '车主回复暂时不便。若确实被挡住出不来，可以再提醒一次。': "The owner says they can't come right now. If you really are blocked, you can nudge once more.",
    '再提醒车主一次': 'Nudge the owner once more',
    '车主已确认': 'Owner confirmed',
    '车主会尽快挪车，请稍候': 'The owner will move the car shortly',
    '车主位置：': 'Owner location:',
    '在地图上查看': 'Open in map',
    '仅对中国大陆用户开放': 'Mainland China only',
    '抱歉，本服务仅对中国大陆用户开放。': 'Sorry — this service is only available in mainland China.',
    '请在大陆地区访问使用。': 'Please access it from mainland China.',
    '重试': 'Retry',
    '发送中...': 'Sending...',
    '省份': 'Province',
    '字母': 'Letters',
    '数字': 'Digits',
    '收起': 'Hide',
    '删除': 'Delete',
    '完成': 'Done',
    '省': 'P',
    '字': 'L',
    '车牌虚拟键盘': 'Plate keyboard',
    '车牌号，点击格子输入': 'Licence plate — tap a box to type',
    '正在等车主确认…': 'Waiting for the owner to confirm...',
    '等待发送...': 'Waiting to send...',
    '正在等待...': 'Waiting...',
    '可以发送了': 'Ready to send',
    '已等待足够时间，现在可以发送通知': 'Enough time has passed — you can send now',
    '已等待足够时间，请点击下方按钮通知车主': 'Enough time has passed — tap the button below to notify the owner',
    '等待车主确认...': 'Waiting for the owner...',
    '请稍候，车主确认后会通知您': "Hang tight — you'll be told once the owner confirms",
    '已再次提醒车主': 'Nudged the owner again',
    '发送失败：': 'Failed to send: ',
    '请稍后重试': 'please try again',
    '网络错误，请稍后重试': 'Network error — please try again',
    '发送超时，请重试': 'Timed out — please try again',
    '通知发送失败': 'The alert failed to send',
    '，请稍后重试': ', please try again',
    '请选择情况说明': "Pick what's going on",
    '车牌号还没填完（不填也能通知；要清空请点键盘上的「删除」）': "The plate is incomplete (it's optional — clear it with Delete on the keyboard)",
    '浏览器不支持定位功能': 'This browser has no geolocation',
    '正在获取位置...': 'Getting location...',
    '位置已获取': 'Location captured',
    '重新获取位置': 'Get location again',
    '定位超时了，可以重试；不填定位也能通知，只是要等 30 秒后发送': 'Location timed out — retry, or skip it (the alert then goes out 30 seconds later)',
    '拿不到位置（未授权或定位不可用）；不填定位也能通知，只是要等 30 秒后发送': 'No location (permission denied or unavailable) — you can still notify without it; the alert then goes out 30 seconds later',
    '二维码已失效，请联系车主。': 'This QR code is no longer valid — please contact the owner.',
    '无效的二维码，请重新扫描。': 'Invalid QR code — please scan again.',
    '车主已开启夜间免打扰，本次没有推送。': 'The owner has quiet hours on, so nothing was sent.',
    '提醒中...': 'Nudging...',
    '🔔 再提醒车主一次': '🔔 Nudge the owner',
    '🔔 立即通知车主': '🔔 Notify now',
    '暂时不能再提醒了': "You can't nudge again right now",
    '提醒失败，请稍后重试': 'Nudge failed — please try again',
    '还剩 {n} 秒...': '{n}s left...',
    '已填写 {n} 位': 'Filled: {n}',
    '车牌：': 'Plate: ',
    '⏱️ {n}分钟后可再次提交': '⏱️ You can submit again in {n} min',
    '车主设备未响应（推送超时）': "The owner's device didn't respond (push timed out)",
    '车主没有可用的推送渠道': 'The owner has no push channel set up',
    '推送渠道网络异常': 'Push channel network error',
    '推送服务暂时出错（{code}）': 'Push service error ({code})',
    '推送渠道拒收（{code}，车主可能换了 Key）': 'Rejected by the push channel ({code} — the owner may have changed the key)',
    '推送失败': 'Push failed',
    '生成挪车二维码': 'Create your move-car QR code',
    '输入 Scan ID 或 Token，生成专属挪车码': 'Enter your Scan ID or token to generate your code',
    'Scan ID 或 Token': 'Scan ID or token',
    '粘贴 Token 或 Scan ID': 'Paste token or Scan ID',
    '生成二维码': 'Generate',
    '下载二维码': 'Download QR',
    '打印': 'Print',
    '复制链接': 'Copy link',
    '使用说明': 'How it works',
    '下载或打印': 'Download or print',
    '二维码，贴在车窗内侧': 'the QR code and stick it inside the window',
    '有人需要您挪车时，': 'When someone needs you to move,',
    '扫码': 'they scan',
    '选择情况并留言': 'pick the situation and leave a note',
    '您会收到': 'You get a',
    'Bark 推送': 'Bark push',
    '，显示挪车位置和原因': 'with the location and reason',
    '文明停车，方便你我他': 'Park considerately',
    '还没有挪车码？去注册 →': 'No code yet? Sign up',
    '二维码 - 扫码挪车': 'QR code - MoveCar',
    '打印挪车码': 'Print your move-car card',
    '打印挪车码 - 扫码挪车': 'Print - MoveCar',
    '尺寸用毫米排版，打印时不要勾选「适应页面」（缩放 100%）才是真实大小。': 'Sizes are laid out in millimetres — when printing, do not tick "Fit to page" (100% scale) so it comes out at real size.',
    '贴在车窗内侧：印刷面朝车外，从外面看方向是正的，不需要镜像。': 'Stick it on the inside of the window: printed side faces out, it reads correctly from outside — no mirroring needed.',
    '二维码默认 Q 级纠错（遮挡 25% 仍可扫）；选圆点风格或中心图标会升到 H 级（30%）。四周留了静区，别往码上压字。': "The QR code defaults to error-correction level Q (still scannable when 25% covered); dot style or a centre icon raises it to level H (30%). A quiet zone is reserved — don't cover the code.",
    '版式': 'Layout',
    '配色': 'Colour',
    '二维码风格': 'QR style',
    '底纹': 'Pattern',
    '主标题': 'Title',
    '副标题': 'Subtitle',
    '底部小字': 'Footer note',
    '印上车主称呼': "Print the owner's name",
    '加边框': 'Border',
    '中心小车图标': 'Centre car icon',
    '下载 PNG（送打印店）': 'Download PNG (for the print shop)',
    '预览': 'Preview',
    '车窗小卡 60×80mm（推荐）': 'Window card 60×80mm (recommended)',
    '名片 90×54mm': 'Card 90×54mm',
    '圆形贴 Ø50mm': 'Round sticker Ø50mm',
    'A4 九宫格（60×80mm × 9）': 'A4 sheet (60×80mm × 9)',
    'A4 名片拼版（90×54mm × 10）': 'A4 cards (90×54mm × 10)',
    '黑白（最省墨、对比最强）': 'Black & white (least ink, best contrast)',
    '蓝色': 'Blue',
    '绿色': 'Green',
    '橙色': 'Orange',
    '青色': 'Teal',
    '紫色': 'Purple',
    '经典方块（最稳）': 'Classic squares (most reliable)',
    '圆点（柔和，打印质量要求高）': 'Dots (softer, needs good printing)',
    '无': 'None',
    '细点阵': 'Fine dots',
    '斜线': 'Stripes',
    '已导出 PNG：{w}×{h}mm（300dpi），请查看浏览器下载。': 'PNG exported: {w}×{h}mm (300 dpi) — check your downloads.',
    '导出失败：': 'Export failed: ',
    '渲染失败：': 'Render failed: ',
    '初始化失败：': 'Init failed: ',
    '缺少 scan_id / token —— 请先在「生成二维码」页面打开本页。': 'Missing scan_id / token — open this page from the QR page.',
    '二维码生成失败': 'Could not render the QR code',
    '⚠️ 已自动切到 H 级纠错（30%）：圆点 / 中心图标会占用容错余量。请用激光或高质量喷墨打印，别缩小、别糊。': "⚠️ Switched to level H (30%) automatically: dots / centre icon eat into the error budget. Use a laser or good inkjet — don't shrink it or let it blur.",
    '请输入 Scan ID 或 Token': 'Enter a Scan ID or token',
    '不存在？请前往注册': 'Not found — please sign up',
    '先点「生成二维码」，再复制链接': 'Generate the code first, then copy the link',
    '此浏览器不支持自动复制，请长按二维码下方链接手动选中复制': "This browser can't copy automatically — long-press the link under the code and copy it manually",
    '复制失败（浏览器拒绝了剪贴板权限），请长按链接手动选中复制': 'Copy failed (the browser blocked clipboard access) — long-press the link and copy it manually',
    '已复制': 'Copied',
    '挪车码': 'move-car code',
    '还没有 Token 可复制：先点「注册并生成二维码」': 'No token yet — sign up first',
    '此浏览器不支持自动复制，请长按 Token 手动选中复制': "This browser can't copy automatically — long-press the token and copy it manually",
    '复制失败（浏览器拒绝了剪贴板权限），请长按 Token 手动选中复制': 'Copy failed (clipboard blocked) — long-press the token and copy it manually',
    '车主自助管理': 'Owner self-service',
    '车主管理 - 扫码挪车': 'Manage - MoveCar',
    '用注册时拿到的 Token 管理你的挪车牌 / 推送方式': 'Manage your move-car code with the token you got at sign-up',
    '粘贴你的 Token（注册成功时给的 16 位）': 'Paste your token (the 16 characters from sign-up)',
    'Token 就是凭据，别发给别人 —— 拿到它的人可以改你的配置，也可以删掉你的数据。': "The token is your credential — don't share it. Anyone who has it can change your settings or delete your data.",
    '读取我的配置': 'Load my settings',
    '留空就是不用 Bark；Bark 和 Webhook 至少要留一个。': 'Leave it empty for no Bark; Bark and Webhook — at least one is required.',
    '车牌号（一行一个，最多 5 个）': 'Plates (one per line, up to 5)',
    '支持内地蓝/绿牌、港澳入出内地（粤Z1234港 / 粤Z1234澳）、香港本地牌（AB1234）、澳门本地牌（MA1234）。': 'Supports mainland blue/green plates, HK/Macau cross-border plates, HK local (AB1234) and Macau local (MA1234).',
    '保存修改': 'Save changes',
    '保存中...': 'Saving...',
    '保存失败': 'Save failed',
    '已保存': 'Saved',
    '删除中...': 'Deleting...',
    '删除失败': 'Delete failed',
    '请先填 Token': 'Enter your token first',
    '读取失败': 'Could not load',
    '已读取你的配置': 'Settings loaded',
    '打开二维码页': 'Open the QR page',
    '去打印挪车码': 'Print the code',
    '确定删除？删除后二维码立即失效，且不可恢复。': 'Delete? The QR code stops working immediately and this cannot be undone.',
    '已删除 {n} 条通知记录，车主数据已清空': 'Deleted {n} notifications — owner data cleared',
    '会立即删除：车主记录、Bark 索引、二维码（扫码直接失效）、通知历史，以及历史里还找得到的通知记录与确认链接。更早的通知记录会按 TTL 自然过期（最多 7 天）。': 'Deletes right away: the owner record, the Bark index, the QR code (scanning stops working), the alert history, plus any alert records and confirm links still reachable from it. Older records expire on their TTL (up to 7 days).',
    '删除后不可恢复': 'This cannot be undone',
    '，要恢复只能重新注册。': ' — the only way back is to sign up again.',
    '我确认要删除这个 Token 的全部数据': 'I confirm deleting all data for this token',
    '删除我的数据': 'Delete my data',
    '删除此车牌': 'Remove this plate',
    '当前车牌：': 'Current plate: ',
    '当前车牌：——': 'Current plate: —',
    '（新能源）': '(new energy)',
    '（汽油车）': '(petrol)',
    '（港澳）': '(HK/Macau)',
    '注册中...': 'Signing up...',
    '注册失败': 'Sign-up failed',
    '请至少填写一个完整车牌号': 'Enter at least one complete plate',
    '车牌格式错误：': 'Invalid plate: ',
    '车牌还没填完：': 'Plate is incomplete: ',
    '发一条测试推送': 'Send a test push',
    '测试推送太频繁，请稍后再试': 'Too many test pushes — please try again later',
    '测试推送已发出': 'Test push sent',
    '测试推送没发出去': "The test push didn't go out",
    '未知原因': 'unknown reason',
    '测试推送已发出，去手机上看看（没收到就检查 Key 是否填对、Bark 是否允许通知）': 'Test push sent — check your phone (if nothing arrives, check the key and whether Bark is allowed to notify)',
    '测试推送没发出去：看看下面对应的原因': "The test push didn't go out — see the reason below",
    '🚗 我到车边了': "🚗 I'm at the car",
    '✅ 已经挪走了': '✅ The car has been moved',
    '已结束': 'All done',
    '谢谢配合，本次挪车提醒已关闭': 'Thanks — this move-car alert is now closed',
    '正在告知车主...': 'Telling the owner...',
    '已告知车主你到车边了': "The owner knows you're at the car",
    '已经告知过车主了': 'The owner was already told',
    '没通知到车主（推送渠道没通），可以先打电话': "Couldn't reach the owner (push channel down) — you may need to call",
    '正在结束...': 'Closing...',
    '没结束成功，请稍后再试': "Couldn't close it — please try again",
    '已挪走': 'Car moved',
  };

  const DICT = {
    zh: null, // 简体就是原文，不需要字典
    'zh-Hant': ZH_HANT,
    en: EN,
  };

  const ALIASES = {
    zh: 'zh', 'zh-cn': 'zh', 'zh-sg': 'zh', 'zh-hans': 'zh', 'zh-hans-cn': 'zh',
    'zh-hant': 'zh-Hant', 'zh-tw': 'zh-Hant', 'zh-hk': 'zh-Hant', 'zh-mo': 'zh-Hant',
    'zh-hant-tw': 'zh-Hant', 'zh-hant-hk': 'zh-Hant',
    en: 'en', 'en-us': 'en', 'en-gb': 'en', 'en-au': 'en', 'en-ca': 'en',
  };

  const STORE_KEY = 'movecar.lang';

  /** 把 BCP-47 标签归一到 zh / zh-Hant / en；认不出返回 null。 */
  function normalize(tag) {
    if (!tag) return null;
    const low = String(tag).trim().toLowerCase().replace(/_/g, '-');
    if (ALIASES[low]) return ALIASES[low];
    const head = low.split('-')[0];
    return ALIASES[head] || null;
  }

  function searchLang() {
    try {
      const q = new URLSearchParams(location.search).get('lang');
      return q ? normalize(q) : null;
    } catch (_) {
      return null;
    }
  }

  function savedLang() {
    try {
      return normalize(localStorage.getItem(STORE_KEY));
    } catch (_) {
      return null;
    }
  }

  function browserLang() {
    const list = (typeof navigator !== 'undefined' && navigator.languages && navigator.languages.length)
      ? navigator.languages
      : [(typeof navigator !== 'undefined' && navigator.language) || 'zh'];
    for (const tag of list) {
      const n = normalize(tag);
      if (n) return n;
    }
    return 'zh';
  }

  function detect() {
    return searchLang() || savedLang() || browserLang();
  }

  /** 翻译一段原文；没有字典或缺词就返回原文。 */
  function translateText(text, lang) {
    const dict = DICT[lang];
    if (!dict || !text) return text;
    const key = String(text).trim();
    if (!key || !Object.prototype.hasOwnProperty.call(dict, key)) return text;
    return String(text).replace(key, dict[key]);
  }

  let current = detect();
  // 记住每个节点 / 属性的原文，才能随时切回简体
  const srcText = new WeakMap();
  const srcAttr = new WeakMap();

  const ATTR_MAP = { placeholder: 'placeholder', title: 'title', 'aria-label': 'aria-label' };

  function translateNodes(lang) {
    if (typeof document === 'undefined' || !document.body || typeof document.createTreeWalker !== 'function') return 0;
    let changed = 0;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const el = node.parentElement;
        if (!el) return NodeFilter.FILTER_REJECT;
        const tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE') return NodeFilter.FILTER_REJECT;
        if (el.closest && el.closest('[data-no-i18n]')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      if (!srcText.has(node)) srcText.set(node, node.nodeValue);
      const src = srcText.get(node);
      if (!src.trim()) continue;
      const next = translateText(src, lang);
      if (node.nodeValue !== next) {
        node.nodeValue = next;
        changed += 1;
      }
    }
    for (const [attr] of Object.entries(ATTR_MAP)) {
      const els = document.querySelectorAll(`[${attr}]`);
      for (const el of els) {
        let map = srcAttr.get(el);
        if (!map) {
          map = {};
          srcAttr.set(el, map);
        }
        if (!(attr in map)) map[attr] = el.getAttribute(attr);
        const next = translateText(map[attr], lang);
        if (next && next !== el.getAttribute(attr)) {
          el.setAttribute(attr, next);
          changed += 1;
        }
      }
    }
    if (document.title) {
      if (!srcAttr.has(document)) srcAttr.set(document, { title: document.title });
      const map = srcAttr.get(document);
      document.title = translateText(map.title, lang);
    }
    return changed;
  }

  function apply(lang) {
    const code = normalize(lang) || current;
    current = code;
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = code === 'zh-Hant' ? 'zh-Hant' : code === 'en' ? 'en' : 'zh-CN';
    }
    return translateNodes(code);
  }

  function setLang(lang) {
    const code = normalize(lang) || 'zh';
    current = code;
    try {
      localStorage.setItem(STORE_KEY, code);
    } catch (_) {}
    apply(code);
    if (typeof document !== 'undefined' && document.dispatchEvent) {
      document.dispatchEvent(new CustomEvent('movecar:lang', { detail: { lang: code } }));
    }
    return code;
  }

  const LABELS = [['zh', '简体'], ['zh-Hant', '繁體'], ['en', 'EN']];

  /** 在 [data-lang-switch] 容器里放三个语言按钮（没有容器就什么都不做）。 */
  function mountSwitcher() {
    if (typeof document === 'undefined') return;
    const host = document.querySelector('[data-lang-switch]');
    if (!host) return;
    host.textContent = '';
    for (const [code, label] of LABELS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = label;
      btn.className = 'lang-btn' + (code === current ? ' active' : '');
      btn.setAttribute('data-set-lang', code);
      btn.setAttribute('aria-pressed', code === current ? 'true' : 'false');
      btn.addEventListener('click', () => {
        setLang(code);
        mountSwitcher();
      });
      host.appendChild(btn);
    }
  }

  window.MoveCarI18n = {
    get lang() { return current; },
    t: (key) => translateText(key, current),
    setLang,
    apply: () => apply(current),
    detect,
    normalize,
    translateText,
    DICT,
    LANG_LABELS: LABELS,
  };

  // 自动初始化（测试环境里 document 不存在时整段跳过）
  if (typeof document !== 'undefined') {
    const run = () => {
      apply(current);
      mountSwitcher();
    };
    if (document.readyState === 'loading' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', run);
    } else {
      run();
    }
  }
})();
