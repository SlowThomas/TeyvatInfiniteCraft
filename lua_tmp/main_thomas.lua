--[[============================================================================
  合成图块模板 · main.lua
  ----------------------------------------------------------------------------
  功能（对应需求 1–6）
    1. 手机 / 手柄 / PC 三端拖拽长方形图块，两块触碰即合成出新图块
    2. 每个图块存自己的信息：名字 + 图标（图标同时支持官方 imageId 与文字符号）
    3. 合成触发时调用的 function 用 ★ 标出，并带稳定的 [TAG] 日志，方便后期 debug
    4. 图块数量上限 100（达到上限后召唤被拒绝并提示）
    5. 「召唤图块」按钮
    6. 把图块拖到「删除区」按钮上即删除该图块（**碰到就删**，不用松手）

  挂载点：服务端控件树中的容器「合成游戏根」（HOST_NAME），本脚本挂在它上面。
  子控件路径全部相对脚本宿主解析，因此把脚本挂到你自己的根容器上、改 HOST_NAME 即可。

  坐标约定：千星原点左下、Y 向上。内部统一用**画布坐标**计算，
  只在写入控件时换算成「相对舞台中心」的 anchoredPosition。
  ============================================================================]]

-- ============================== 配置区（改这里） ==============================

local HOST_NAME = "合成游戏根"          -- 脚本宿主容器名（你已有的根就改这里）
local TEMPLATE_INDEX = 1073807714       -- 存档备用：客户端模板「图块模板」的索引。当前实现改用**图块池**（100 个预先放在舞台下的控件），运行期不再实例化

local MAX_BLOCKS = 100                  -- 需求 4：图块数量上限
local BLOCK_H = 52                      -- 图块高度（固定）
local BLOCK_W_MIN = 96                  -- 图块宽度下限（词条很短时）
local BLOCK_W_MAX = 460                 -- 图块宽度上限（再长就靠缩小字号到 MIN_FONT_SIZE）
local ICON_W = 30                       -- 图标宽度
local PAD_TXT, GAP_ICON = 12, 8          -- 文字左右内边距 / 图标与文字的间距
local TEXT_UNIT_W = 9                   -- 每"宽度单位"在 fontSize=18 下的像素宽（拉丁 1、CJK 2）——保持原有字号/宽度观感
local TEXT_INNER_PAD = 8                -- 文本框左右内边距（可用宽度 = 框宽 - 2*它）
local MIN_FONT_SIZE = 12                -- 名字自动缩小后的字号下限（保持原有字号观感）
local GAP = 8                           -- 槽位间距（> 0，保证召唤后不会立刻触碰合成）
local BAR, PAD = 96, 8                  -- 底部操作栏高度 / 屏幕边距
local CURSOR_SPEED = 420                -- 虚拟光标速度 px/s（手柄摇杆 / 键盘）
local STICK_DEADZONE = 0.25             -- 摇杆死区（真机按手感调）
local MERGE_ON_CONTACT = false          -- 合成触发时机：false=玩家松开鼠标/手指时判定（当前需求）；true=拖动途中碰到就合成
local DELETE_ON_CONTACT = false         -- 删除触发时机：false=玩家松开鼠标/手指时才判定（当前需求）；true=图块一碰到删除区就立刻删
local NOTICE_SECONDS = 1.5              -- 顶部提示（如「（无可用空间）」）显示秒数
local DELETE_BAND_RATIO = 0.25          -- 拖拽到"屏幕高度 25% 以下"即删除（替代原来的「拖到这里删除」按钮）
local DELETE_LINE_HINT = "Drag here to delete"          -- 删除线正下方的提示文案
local SHOW_DELETE_LINE = true           -- 是否画出这条删除分界线（复用原「删除区」控件画成 4px 横线）
local HALF_STEPS = { 0, 0.5 }            -- 落点候选的半步偏移（加密网格用）
local PANEL_W = 300                      -- 常驻搜词面板宽度（生成区要避开它）
local LIST_ALWAYS_ON = true              -- 搜词面板常驻：任何路径都不允许把它关掉

-- 词条 + 合成表：词条使用 0-based index；合成结果直接从 combinations.bin 查表
 local terms = require("terms")
local combinationData = require("combinations_base64")

-- Optional, lightweight derivation tree generated offline by build_hints.mjs.
-- Missing hints.lua must never stop the core merge game from loading.
local hintParents = {}
do
  local ok, data = pcall(require, "hints")
  if ok and type(data) == "table" then
    hintParents = data
  else
    print("[HINT] hints.lua unavailable; hint UI disabled until the module is generated")
  end
end

local N = 0

for index in pairs(terms) do
    if type(index) == "number" and index >= N then
        N = index + 1
    end
end

local index_of = {}

for index, term in pairs(terms) do
    index_of[term.id] = index
end


-- ==================== Combination database ====================

local BASE64_CHUNK_SIZE = 8192
local BASE64_QUARTETS_PER_CHUNK = BASE64_CHUNK_SIZE // 4


local function base64Value(c)
    if c >= 65 and c <= 90 then
        return c - 65
    end

    if c >= 97 and c <= 122 then
        return c - 71
    end

    if c >= 48 and c <= 57 then
        return c + 4
    end

    if c == 43 then return 62 end
    if c == 47 then return 63 end

    return 0
end


local function base64Quartet(index)
    local chunkIndex =
        index // BASE64_QUARTETS_PER_CHUNK + 1

    local quartetInChunk =
        index % BASE64_QUARTETS_PER_CHUNK

    local offset = quartetInChunk * 4 + 1

    local chunk = combinationData[chunkIndex]

    local a, b, c, d =
        string.byte(chunk, offset, offset + 3)

    return
        base64Value(a),
        base64Value(b),
        base64Value(c),
        base64Value(d)
end


local function readUInt16LE(byteOffset)
    local quartetIndex = byteOffset // 3
    local byteInQuartet = byteOffset % 3

    local a, b, c, d = base64Quartet(quartetIndex)

    if byteInQuartet == 0 then
        local lo =
            (a << 2) |
            (b >> 4)

        local hi =
            ((b & 0x0F) << 4) |
            (c >> 2)

        return lo | (hi << 8)

    elseif byteInQuartet == 1 then
        local lo =
            ((b & 0x0F) << 4) |
            (c >> 2)

        local hi =
            ((c & 0x03) << 6) |
            d

        return lo | (hi << 8)

    else
        local lo =
            ((c & 0x03) << 6) |
            d

        local na, nb =
            base64Quartet(quartetIndex + 1)

        local hi =
            (na << 2) |
            (nb >> 4)

        return lo | (hi << 8)
    end
end


local function pair_index(a, b)
    if a > b then
        a, b = b, a
    end

    return a * N - (a * (a + 1)) // 2 + b
end


local function combine(a, b)
    return readUInt16LE(pair_index(a, b) * 2)
end

-- terms.lua 资料层：名称按客户端语言读取；图块颜色按 labels 决定。
local DEFAULT_BODY_ID = 100001
local DEFAULT_ICON_ID = 100001
local DEFAULT_COLOR = { 207, 214, 224 }

-- terms.lua 当前已有 en/ja/zhCN/zhTW；以后补 Spanish/Russian 时使用 es/ru 字段即可。
-- 未提供对应翻译时自动回退到 English -> zhCN -> id。
local LANGUAGE_FIELD = {
  { enum = Enum.LanguageType.LanguageEng, field = "en" },
  { enum = Enum.LanguageType.LanguageJpn, field = "ja" },
  { enum = Enum.LanguageType.LanguageChs, field = "zhCN" },
  { enum = Enum.LanguageType.LanguageCht, field = "zhTW" },
  { enum = Enum.LanguageType.LanguageSpa, field = "es" },
  { enum = Enum.LanguageType.LanguageRus, field = "ru" },
}

local currentLanguageField = "en"

local function refreshLanguage()
  local ok, lang = pcall(function() return game.GetLanguageType() end)
  if not ok or lang == nil then
    currentLanguageField = "en"
    return currentLanguageField
  end
  for _, item in ipairs(LANGUAGE_FIELD) do
    if lang == item.enum then
      currentLanguageField = item.field
      return currentLanguageField
    end
  end
  currentLanguageField = "en"
  return currentLanguageField
end

local function termName(term)
  if not term then return "?" end
  local v = term[currentLanguageField]
  if type(v) == "string" and v ~= "" then return v end
  if type(term.en) == "string" and term.en ~= "" then return term.en end
  if type(term.zhCN) == "string" and term.zhCN ~= "" then return term.zhCN end
  return tostring(term.id or "?")
end

local LABEL_COLORS = {
  ["element"] = { 235, 126, 76 },
  ["gemstone"] = { 170, 125, 220 },
  ["enemy-boss"] = { 190, 75, 92 },
  ["drop-boss"] = { 210, 110, 130 },
  ["enemy"] = { 178, 83, 83 },
  ["weapon"] = { 180, 145, 72 },
  ["weapon-material"] = { 188, 157, 92 },
  ["talent-material"] = { 114, 145, 205 },
  ["food"] = { 213, 155, 86 },
  ["specialty"] = { 121, 176, 116 },
  ["living-being"] = { 105, 172, 145 },
  ["drop"] = { 142, 151, 171 },
  ["item"] = { 128, 154, 187 },
  ["facility"] = { 114, 130, 151 },
  ["object"] = { 151, 141, 126 },
}

-- Multiple labels are common (for example region + drop), so only recognized visual
-- categories participate and the first matching category below wins.
local LABEL_PRIORITY = {
  "element", "enemy-boss", "drop-boss", "enemy", "weapon",
  "gemstone", "weapon-material", "talent-material", "food",
  "specialty", "living-being", "drop", "facility", "object", "item",
}

local function hasLabel(term, wanted)
  if not term or type(term.labels) ~= "table" then return false end
  for _, label in pairs(term.labels) do
    if label == wanted then return true end
  end
  return false
end

local function colorForTerm(term)
  for _, label in ipairs(LABEL_PRIORITY) do
    if hasLabel(term, label) then return LABEL_COLORS[label] end
  end
  return DEFAULT_COLOR
end

local function defOf(termIndex)
  local term = terms[termIndex]
  if not term then return nil end
  return {
    name = termName(term),
    bodyId = DEFAULT_BODY_ID,
    iconId = DEFAULT_ICON_ID,
    color = colorForTerm(term),
  }
end

-- 配置仍用稳定的 term.id 表达，启动时转换为 combinations.bin 使用的 index。
local PRESET_DEFS = {}
for _, id in ipairs({ "hydro", "pyro" }) do
  local index = index_of[id]
  if index ~= nil then PRESET_DEFS[#PRESET_DEFS + 1] = index end
end

local UNLOCK_SEED = {}
for _, id in ipairs({'pyro', 'hydro', 'dendro', 'electro', 'anemo', 'cryo', 'geo', 'physical', 'slime', 'hilichurl'}) do
  local index = index_of[id]
  if index ~= nil then UNLOCK_SEED[#UNLOCK_SEED + 1] = index end
end

-- 输入键名（官方 Enum.KeyEventType 全名；手柄确认键可直接用 key 动作注入测试）
local KEY_CONFIRM = { "ControllerMenuConfirmKeyDown", "KeyboardInteractKeyDown" }
local KEY_MOVE = {
  forward = "KeyboardMoveForwardKey",
  backward = "KeyboardMoveBackwardKey",
  left = "KeyboardMoveLeftKey",
  right = "KeyboardMoveRightKey",
}

-- ============================== 运行期状态 ==============================

local MergeGame = {}                    -- 所有函数都挂在这张表上，便于 [CALL] 日志与调试

local host, stage, delZone, spawnBtn, clearBtn, statusText, vcursorCtrl
local W, H = 0, 0                       -- 画布尺寸
local STAGE_CX, STAGE_CY = 0, 0         -- 舞台中心（画布坐标）
local DELETE_BAND_TOP = 0               -- 删除分界线的 y（画布坐标）= H * DELETE_BAND_RATIO
local slots = {}                        -- 槽位（画布坐标，中心向外；仅用于日志/初始光标）
local slotRows = {}                     -- 各行的 y（中心向外）——落点按"实际宽度"现算
local blocks = {}                       -- id -> rec
local order = {}                        -- 渲染/遍历顺序（id 列表）
local pool, poolFree = {}, {}           -- 图块池：pool[i]={ctrl,body,icon,label,rec}；poolFree=空闲池位下标
local nextId = 1
local mergeCount = 0
local sessions = {}                     -- touchId -> 拖拽会话
local virtual = { active = false, x = 0, y = 0, holding = nil, pickX = 0, pickY = 0 }
local heldKey = { forward = false, backward = false, left = false, right = false }
local loggedUpdate = false
local notice = { text = "", expireAt = 0 }   -- 顶部提示：levelTime < notice.expireAt 时显示
local levelTime = 0                       -- 用 dt 累加的运行时间（提示计时用）

-- ============================== 小工具 ==============================

local function log(msg)
  print(msg)
end

local function count()
  local n = 0
  for _ in pairs(blocks) do n = n + 1 end
  return n
end

local function clamp(v, lo, hi)
  if v < lo then return lo end
  if v > hi then return hi end
  return v
end

local function round(v)
  return math.floor(v * 100 + 0.5) / 100
end

-- 舞台内可放图块的中心范围（画布坐标）。落位时图块必须在舞台内（INV-5）
local function clampX(x, w) w = w or BLOCK_W_MIN return clamp(x, PAD + w / 2, W - PAD - w / 2) end
local function clampY(y) return clamp(y, DELETE_BAND_TOP + BLOCK_H / 2, H - PAD - BLOCK_H / 2) end   -- 落位必须停在删除线之上
-- 拖拽中允许压到底部操作栏，否则删除区/召唤按钮永远够不到（见 tests/cases.md delete-zone）
local function clampBarY(y) return clamp(y, PAD + BLOCK_H / 2, H - PAD - BLOCK_H / 2) end

-- 画布坐标 → 相对舞台中心的 anchoredPosition；allowOverBar=true 用于拖拽过程
local function place(rec, allowOverBar)
  rec.cx = clampX(rec.cx, rec.w)
  rec.cy = allowOverBar and clampBarY(rec.cy) or clampY(rec.cy)
  rec.ctrl:SetAnchoredPosition(rec.cx - STAGE_CX, rec.cy - STAGE_CY)
end

-- 以**图形底板**的尺寸算矩形：优先用运行时实测的 rec.pw/rec.ph，拿不到才退回设定值
local function rectOf(rec)
  local hw = (rec.pw or rec.w or BLOCK_W_MIN) / 2
  local hh = (rec.ph or BLOCK_H) / 2
  return {
    l = rec.cx - hw, r = rec.cx + hw,
    b = rec.cy - hh, t = rec.cy + hh,
  }
end

local function overlap(a, b)
  return a.l < b.r and a.r > b.l and a.b < b.t and a.t > b.b
end

local function pointInRect(x, y, r)
  return x >= r.l and x <= r.r and y >= r.b and y <= r.t
end

-- 词条宽度估算（字节级，不依赖 utf8 库）：ASCII 1 个单位、CJK 2 个单位
local function textUnits(s)
  local n, i, len = 0, 1, #s
  while i <= len do
    local b = string.byte(s, i)
    if b < 0x80 then n = n + 1 i = i + 1
    elseif b < 0xE0 then n = n + 2 i = i + 2
    else n = n + 2 i = i + 3 end   -- CJK（3 字节）按 2 个宽度单位
  end
  return n
end

-- 该词条对应的图块宽度：左右内边距 + 图标 + 间距 + 文字，并夹在 [MIN, MAX]
function MergeGame.widthOf(termIndex)
  local def = defOf(termIndex)
  local w = PAD_TXT * 2 + ICON_W + GAP_ICON + textUnits(def.name) * TEXT_UNIT_W + TEXT_INNER_PAD * 2
  return clamp(w, BLOCK_W_MIN, BLOCK_W_MAX)
end

-- ============================== 词条解锁（召唤时从这里选） ==============================
local unlocked, unlockedSet = {}, {}     -- 已解锁词条：数组（随机取）+ 集合（去重）
local rebuildListSource                  -- forward declaration; implementation is in list/search section

function MergeGame.unlock(key, reason)
  if not terms[key] or unlockedSet[key] then return false end
  unlockedSet[key] = true
  unlocked[#unlocked + 1] = key
  rebuildListSource()             -- 搜索/筛选开启时也要让新解锁状态立刻反映到结果中
  MergeGame.refreshListIfOpen()   -- 面板开着时立刻把新词条刷进列表
  log(string.format("[UNLOCK] key=%s name=%s reason=%s 已解锁=%d",
    terms[key].id, termName(terms[key]), tostring(reason), #unlocked))
  return true
end

-- ============================== 已解锁词条面板（右侧列表，点一行生成该词条） ==============================
local LIST_NAME = "词条列表"
local LIST_ROW_NAME = "词条项"
local LIST_MAX_ROWS = 15                 -- 面板 15 个词条显示器
local listPanel, listRows, listRowKeys = nil, {}, {}
local listOpen = false
local LIST_PAGE_SIZE = 15                    -- 每页条数
local listPageNo, listPageCount, listSource, listTotal = 1, 1, {}, 0
local pageLabel, prevBtn, nextBtn = nil, nil, nil
local listAllKeys = {}                       -- 全部词条 key（排序后分页，未来 2000+ 也适用）
local listSearchQuery = ""
local listLabelFilter = nil
local LIST_SHOW_LOCKED_WHEN_SEARCHING = true   -- 搜索时允许看到未解锁词条；点击它显示 hint
local hintText = nil

local function normalizeSearch(s)
  s = tostring(s or "")
  s = s:match("^%s*(.-)%s*$") or ""
  return string.lower(s)
end

local function termMatchesSearch(term, query)
  if not term then return false end
  if listLabelFilter and not hasLabel(term, listLabelFilter) then return false end
  if query == "" then return true end
  local fields = { term.id, term.en, term.ja, term.zhCN, term.zhTW, term.es, term.ru }
  for _, value in ipairs(fields) do
    if type(value) == "string" and string.find(string.lower(value), query, 1, true) then
      return true
    end
  end
  return false
end

rebuildListSource = function()
  local query = normalizeSearch(listSearchQuery)
  listSource = {}

  -- Normal browser mode stays strictly unlocked. Search/filter mode may include locked
  -- terms so the same panel can also act as the hint target picker.
  local source = unlocked
  if LIST_SHOW_LOCKED_WHEN_SEARCHING and (query ~= "" or listLabelFilter ~= nil) then
    source = listAllKeys
  end

  for _, key in ipairs(source) do
    local term = terms[key]
    if term and termMatchesSearch(term, query) then
      listSource[#listSource + 1] = key
    end
  end

  table.sort(listSource, function(a, b)
    local au, bu = unlockedSet[a] and 1 or 0, unlockedSet[b] and 1 or 0
    if au ~= bu then return au > bu end
    return termName(terms[a]) < termName(terms[b])
  end)
end

function MergeGame.setSearchQuery(query)
  listSearchQuery = tostring(query or "")
  listPageNo = 1
  rebuildListSource()
  MergeGame.refreshListIfOpen()
  log(string.format("[SEARCH] query=%s results=%d", listSearchQuery, #listSource))
  return #listSource
end

function MergeGame.setListLabelFilter(label)
  if label == nil or label == "" then listLabelFilter = nil else listLabelFilter = tostring(label) end
  listPageNo = 1
  rebuildListSource()
  MergeGame.refreshListIfOpen()
  log(string.format("[SEARCH] label=%s results=%d", tostring(listLabelFilter), #listSource))
  return #listSource
end

function MergeGame.listJump(page)
  local p = math.floor(tonumber(page) or 1)
  listPageNo = clamp(p, 1, listPageCount)
  MergeGame.refreshList()
end

-- 解析面板与各行（行是 cursor 类控件，支持 CursorClick），并一次性注册点击
function MergeGame.buildList()
  listPanel = host and host:GetChild(LIST_NAME)
  if not listPanel then
    printerr("[LIST] 存档里没有面板控件 " .. LIST_NAME .. "（旧存档或未导入最新 GIA）→ 召唤按钮退化为随机生成；",
      "载入最新存档（含 词条列表 + 词条项1..16）即可启用选择面板")
    return
  end
  listRows, listRowKeys = {}, {}
  for i = 1, LIST_MAX_ROWS do
    local row = listPanel:GetChild(LIST_ROW_NAME .. i)
    if not row then
      printerr(string.format("[LIST] 缺少行 %s%d", LIST_ROW_NAME, i))
      break
    end
    listRows[i] = { ctrl = row, icon = row:GetChild("图块图标"), label = row:GetChild("图块名字") }
    local idx = i                     -- 闭包捕获：不能直接用循环变量 i
    row:AddCursorEventListener(Enum.CursorEventType.CursorClick, function(evt)
      MergeGame.onListRowClicked(idx)
      return true
    end)
    row:SetVisible(false)
  end
  -- 面板位置（Lua 侧统一，跨画布自适应）：右对齐、离屏幕顶边 60px
  listPanel:SetAnchoredPosition((W - PAD - 150) - W / 2, (H - 60 - 242) - H / 2)
  -- 面板占用矩形（画布坐标）：拖到这里的图块视同拖到删除区 → 删除（否则会被面板盖住、无法再操作）
  local pcx = W - PAD - PANEL_W / 2
  local pcy = H - 60 - 250
  MergeGame.panelRect = { l = pcx - PANEL_W / 2, r = pcx + PANEL_W / 2, b = pcy - 250, t = pcy + 250 }
  -- 数据源：全部词条（按 key 排序 → 分页稳定）。要改成"只列已解锁"就把 listSource 换成 unlocked
  listAllKeys = {}
  for k in pairs(terms) do listAllKeys[#listAllKeys + 1] = k end
  table.sort(listAllKeys, function(a, b) return terms[a].id < terms[b].id end)
  rebuildListSource()         -- 无搜索时只列已解锁；搜索/标签筛选时可显示未解锁供 hints 使用
  -- 页码文本 + 上一页 / 下一页
  pageLabel = listPanel:GetChild("页码文本")
  prevBtn = listPanel:GetChild("上一页按钮")
  nextBtn = listPanel:GetChild("下一页按钮")
  hintText = listPanel:GetChild("提示文本")     -- optional: multiline text box for synthesis hints
  if prevBtn then
    prevBtn:AddCursorEventListener(Enum.CursorEventType.CursorClick, function(evt) MergeGame.listPrev() return true end)
  else
    printerr("[LIST] 缺少 上一页按钮")
  end
  if nextBtn then
    nextBtn:AddCursorEventListener(Enum.CursorEventType.CursorClick, function(evt) MergeGame.listNext() return true end)
  else
    printerr("[LIST] 缺少 下一页按钮")
  end
  -- 底板：Lua 侧再保证一次（可见 / 尺寸 / 矩形图元 / 深色），避免存档字段缺失导致"没有底板"
  local panelBg = listPanel:GetChild("面板底板")
  if panelBg then
    panelBg:SetVisible(true)
    panelBg:SetSizeDelta(PANEL_W, H)   -- 底板高度 = 屏幕高度（需求：铺满）
  -- 面板铺满整屏高度：整条右侧都是面板（拖进这里的图块视同删除区）
  listPanel:SetSizeDelta(PANEL_W, H)
  listPanel:SetAnchoredPosition((W - PAD - PANEL_W / 2) - W / 2, 0)
  MergeGame.panelRect = { l = W - PAD - PANEL_W, r = W - PAD, b = 0, t = H }
  -- 15 行 / 页码 / 翻页按钮 在 Lua 侧重排（所以存档不必重导）
  local ROW_H = 34
  for i, row in ipairs(listRows) do
    row.ctrl:SetSizeDelta(PANEL_W - 16, ROW_H - 4)
    row.ctrl:SetAnchoredPosition(0, (H / 2 - 30) - (i - 1) * ROW_H)
    if row.icon then row.icon:SetAnchoredPosition(-(PANEL_W / 2) + 30, 0) end
    if row.label then
      row.label:SetSizeDelta(PANEL_W - 80, 26)
      row.label:SetAnchoredPosition(18, 0)
    end
  end
  if pageLabel then pageLabel:SetAnchoredPosition(0, -(H / 2) + 150) end
  if prevBtn then prevBtn:SetAnchoredPosition(-68, -(H / 2) + 66) end
  if nextBtn then nextBtn:SetAnchoredPosition(68, -(H / 2) + 66) end
  log(string.format("[LIST] 面板铺满右侧：%dx%d，行高 %d，15 行", PANEL_W, H, ROW_H))
    panelBg:SetAnchoredPosition(0, 0)
    -- 底板可能被做成"文本框(bgColor 实心)"或"图片(imageColor)"，两种都设置一次；pcall 保护防属性不适用
    pcall(function() panelBg.text = "" end)
    pcall(function() panelBg.bgColor = Color(58, 40, 84, 255) end)      -- 深紫：与蓝色舞台明显区分
    pcall(function() panelBg.imageColor = Color(58, 40, 84, 255) end)
    pcall(function() panelBg.raycastTarget = false end)
    log("[LIST] 底板已设置：深紫 300x500（文本框背景色 + 图片色双保险）")
  else
    printerr("[LIST] 缺少 面板底板（将继续显示列表，但没有底板）")
  end
  listPanel:SetVisible(false)
  log(string.format("[LIST] buildList 就绪 %d 行", #listRows))
end

-- 把"已解锁词条"刷进列表：第 i 行显示第 i 个已解锁词条，多余的行隐藏
function MergeGame.refreshList()
  if not listPanel then return end
  listTotal = #listSource
  listPageCount = math.max(1, math.ceil(listTotal / LIST_PAGE_SIZE))
  if listPageNo > listPageCount then listPageNo = listPageCount end
  if listPageNo < 1 then listPageNo = 1 end
  local base = (listPageNo - 1) * LIST_PAGE_SIZE
  local shown = 0
  for i, row in ipairs(listRows) do
    local key = listSource[base + i]
    if key then
      local def = defOf(key)
      row.ctrl.name = "词条项#" .. terms[key].id          -- 行名带 key，便于用例断言
      if row.icon and row.icon.SetImage then
        row.icon:SetImage(Enum.ImageSource.StaticReference, def.iconId or 100002)
      end
      if row.label then
        row.label.text = unlockedSet[key] and def.name or ("? " .. def.name)
        row.label.fontSize = 14
        row.label.bgColor = Color(0, 0, 0, 0)
        row.label.fontColor = unlockedSet[key]
          and Color(255, 255, 255, 255)
          or Color(165, 165, 175, 255)                   -- 未解锁搜索结果：灰字 + ?
      end
      row.ctrl:SetVisible(true)
      listRowKeys[i] = key
      shown = shown + 1
    else
      row.ctrl:SetVisible(false)
      listRowKeys[i] = nil
    end
  end
  if pageLabel then
    pageLabel.text = string.format("Page %d/%d · %d", listPageNo, listPageCount, listTotal)
    pageLabel.bgColor = Color(0, 0, 0, 0)
    pageLabel.fontColor = Color(255, 255, 255, 255)
  end
  log(string.format("[LIST] 第 %d/%d 页，显示 %d 条（共 %d 条）", listPageNo, listPageCount, shown, listTotal))
end

function MergeGame.refreshListIfOpen()
  if listPanel and listOpen then MergeGame.refreshList() end
end

function MergeGame.listPrev()
  listPageNo = listPageNo - 1
  MergeGame.refreshList()
end

function MergeGame.listNext()
  listPageNo = listPageNo + 1
  MergeGame.refreshList()
end

function MergeGame.setListOpen(open)
  if not listPanel then return end
  if LIST_ALWAYS_ON and not open then open = true end   -- 常驻：不允许被关掉
  listOpen = open and true or false
  if listOpen then listPageNo = 1 MergeGame.refreshList() end   -- 每次打开从第 1 页开始
  listPanel:SetVisible(listOpen)
  log(string.format("[LIST] 面板%s", listOpen and "打开" or "关闭"))
end

-- 点某一行：生成该行的词条并收起面板
function MergeGame.onListRowClicked(i)
  local key = listRowKeys[i]
  log(string.format("[LIST] 点击第 %d 行 key=%s", i, tostring(key ~= nil and terms[key].id or nil)))
  if not key then return end
  -- 已解锁：生成。未解锁：不生成，改为显示一条从当前进度可执行的合成提示。
  if unlockedSet[key] then
    MergeGame.spawnBlock(key, nil)
  else
    MergeGame.showHint(key)
  end
  MergeGame.refreshList()
end

-- 搜索并选取一个已解锁的词条（内部用；召唤按钮现在打开面板让玩家选）
function MergeGame.pickUnlockedKey()
  local n = #unlocked
  if n == 0 then return nil end
  local key = unlocked[math.random(n)]
  log(string.format("[SPAWN] pickUnlocked key=%s name=%s（%d 个已解锁可选中）",
    terms[key].id, terms[key].en, n))
  return key
end

local function slotPos(i)
  local s = slots[i]
  if s then return s.cx, s.cy end
  return STAGE_CX, STAGE_CY
end

-- ============================== Hints：未解锁词条的合成路线 ==============================

local function resolveTermKey(value)
  if type(value) == "number" and terms[value] then return value end
  if type(value) == "string" then return index_of[value] end
  return nil
end

-- hints.lua stores one offline-computed parent pair for each reachable term:
--   [resultIndex] = { a = ingredientIndexA, b = ingredientIndexB }
-- At runtime we stop recursion as soon as an ingredient is already unlocked, so the
-- displayed route automatically shortens as the player progresses.
function MergeGame.buildHintSteps(target)
  local targetKey = resolveTermKey(target)
  if targetKey == nil then return nil, "Unknown term" end
  if unlockedSet[targetKey] then return {}, nil end

  local steps, emitted, visiting = {}, {}, {}
  local function visit(key)
    if unlockedSet[key] or emitted[key] then return true end
    if visiting[key] then return false end
    local parent = hintParents[key]
    if type(parent) ~= "table" then return false end
    local a, b = parent.a or parent[1], parent.b or parent[2]
    if not terms[a] or not terms[b] then return false end

    visiting[key] = true
    if not visit(a) then visiting[key] = nil return false end
    if not visit(b) then visiting[key] = nil return false end
    visiting[key] = nil

    steps[#steps + 1] = { a = a, b = b, result = key }
    emitted[key] = true
    return true
  end

  if not visit(targetKey) then
    return nil, "No generated hint path for this term"
  end
  return steps, nil
end

function MergeGame.getHintText(target)
  local targetKey = resolveTermKey(target)
  if targetKey == nil then return "Unknown term" end
  if unlockedSet[targetKey] then
    return termName(terms[targetKey]) .. " is already unlocked."
  end

  local steps, err = MergeGame.buildHintSteps(targetKey)
  if not steps then return err end
  if #steps == 0 then return termName(terms[targetKey]) .. " is already unlocked." end

  local lines = { "Hint: " .. termName(terms[targetKey]) }
  for i, step in ipairs(steps) do
    lines[#lines + 1] = string.format("%d. %s + %s -> %s",
      i, termName(terms[step.a]), termName(terms[step.b]), termName(terms[step.result]))
  end
  return table.concat(lines, "\n")
end

function MergeGame.showHint(target)
  local text = MergeGame.getHintText(target)
  if hintText then
    hintText.text = text
    hintText.bgColor = Color(0, 0, 0, 0)
    hintText.fontColor = Color(255, 255, 255, 255)
  else
    -- Existing saves do not have to add a new control immediately: the full route is
    -- still visible in the log, while the HUD shows a short notification.
    log("[HINT] " .. string.gsub(text, "\n", " | "))
    MergeGame.showNotice("Hint generated; see log")
  end
  return text
end

-- ============================== 服务端（薄） ==============================

-- 图块数 / 合成数变化时通知服务端（服务端逻辑把两个 int 写进 Level 变量）
function MergeGame.notifyServer()
  local n = count()
  local sig = game.ServerSignal("MergeGame_StatsChanged")
  sig:AddInt(n)
  sig:AddInt(mergeCount)
  sig:SendSignal()
  log(string.format("[SERVER] notifyServer blocks=%d merges=%d", n, mergeCount))
end

-- ============================== HUD ==============================

-- 顶部提示：复用 状态文本，显示 NOTICE_SECONDS 秒（期间盖住「图块 N/100」并变警示色）
function MergeGame.showNotice(text)
  notice.text = text
  notice.expireAt = levelTime + NOTICE_SECONDS
  log(string.format("[NOTICE] %s", text))
  MergeGame.updateHud()
end

-- 提示到期后恢复显示图块计数
function MergeGame.tickNotice()
  if notice.expireAt > 0 and levelTime >= notice.expireAt then
    notice.expireAt = 0
    MergeGame.updateHud()
    log("[NOTICE] 提示结束，恢复显示图块计数")
  end
end

function MergeGame.updateHud()
  if not statusText then return end
  if notice.expireAt > 0 and levelTime < notice.expireAt then
    statusText.text = notice.text
    statusText.fontColor = Color(255, 107, 107, 255)   -- 警示色
  else
    statusText.text = string.format("Blocks %d/%d", count(), MAX_BLOCKS)
    statusText.fontColor = Color(255, 255, 255, 255)   -- 正常白色
  end
end

-- ============================== 布局 ==============================

function MergeGame.buildLayout()
  -- 注意：真机上 GetUICanvasSize() 可能返回**小数**（例如 1280.5）。若直接交给 string.format("%d")
  -- 会报 "number has no integer representation"（模拟器返回整数，所以只在真机暴露）。这里统一取整。
  local rawW, rawH = game.GetUICanvasSize()
  W = math.floor(tonumber(rawW) or 1280)     -- 取整失败则退回 mobile-16-9 设计尺寸
  H = math.floor(tonumber(rawH) or 720)
  log(string.format("[CALL] MergeGame.buildLayout rawCanvas=%s x %s → 取整 %d x %d",
    tostring(rawW), tostring(rawH), W, H))
  STAGE_CX, STAGE_CY = W / 2, (H + BAR) / 2   -- 舞台占 画布 (PAD, BAR+PAD)–(W-PAD, H-PAD)，中心 y=(H+BAR)/2（=408@720）

  local stageW, stageH = W - PAD * 2, H - BAR - PAD * 2
  stage:SetSizeDelta(stageW, stageH)
  stage:SetAnchoredPosition(0, BAR / 2)   -- 相对画布中心上移半个操作栏高 → 舞台正好落在操作栏上方（原来写成 -BAR/2，舞台上沿压住了操作栏，差 96px）

  -- 删除区（拖入即删）上移到召唤按钮正上方；底部原来那个位置给「清除全部」
  delZone:SetSizeDelta(220, 80)
  delZone:SetAnchoredPosition((W - PAD - 110) - W / 2, (BAR + PAD + 40) - H / 2)
  clearBtn:SetSizeDelta(220, 80)
  clearBtn:SetAnchoredPosition((PAD + 110) - W / 2, BAR / 2 - H / 2)
  -- 删除盘再向左上挪 24px：离屏幕右边缘/下边栏留出余量，图块可以"整个放进去"
  -- 现在是 画布 (W-PAD-244, BAR+PAD+24) 到 (W-PAD-24, BAR+PAD+104) → 1280×720 上为 (1028,128)–(1248,208)
  delZone:SetAnchoredPosition((W - PAD - 134) - W / 2, (BAR + PAD + 64) - H / 2)
  spawnBtn:SetSizeDelta(220, 80)
  spawnBtn:SetAnchoredPosition((W - PAD - 110) - W / 2, BAR / 2 - H / 2)
  statusText:SetSizeDelta(W - 2 * (PAD + 220) - 16, 80)
  statusText:SetAnchoredPosition(0, BAR / 2 - H / 2)
  vcursorCtrl:SetSizeDelta(110, 74)   -- 比图块(96×52)略大：读到“光标框住了这块”

  -- 删除规则：屏幕高度 20% 以下即删除 → zoneRect 是"整幅宽度 × 分界线以下"的带子
  DELETE_BAND_TOP = math.floor(H * DELETE_BAND_RATIO + 0.5)   -- 取整，避免小数进 %d / 命中矩形
  MergeGame.zoneRect = { l = 0, r = W, b = 0, t = DELETE_BAND_TOP }
  MergeGame.deleteBandTop = DELETE_BAND_TOP
  -- 原「拖到这里删除」按钮改造成一条 4px 横向分界线（不再需要文字）
  -- 删除线只覆盖"游玩区"（右侧被搜词面板占掉），并居中于游玩区中间
  local playRight = W - PAD - PANEL_W - 10
  local lineW = math.max(200, playRight - PAD)
  lineW = lineW - (lineW % 2)               -- 取偶数：中心点才不会出现 .5（真机 1599 宽就是奇数）
  local lineCx = PAD + lineW / 2
  delZone:SetSizeDelta(lineW, 4)
  delZone:SetAnchoredPosition(lineCx - W / 2, DELETE_BAND_TOP - H / 2)
  delZone:SetVisible(SHOW_DELETE_LINE)
  local bandBg = delZone:GetChild("删除区底")
  if bandBg then
    bandBg:SetSizeDelta(lineW, 4)
    bandBg:SetAnchoredPosition(0, 0)
  end
  -- 线的上方显示一句提示（复用原「删除区文字」控件，右端对齐、贴着线之上）
  local bandTxt = delZone:GetChild("删除区文字")
  if bandTxt then
    bandTxt:SetVisible(SHOW_DELETE_LINE)
    bandTxt.text = DELETE_LINE_HINT
    bandTxt:SetSizeDelta(400, 40)
    bandTxt:SetAnchoredPosition(0, -24)   -- 相对这条线：水平居中、线之下 24px
    bandTxt.fontColor = Color(255, 190, 190, 255)
    bandTxt.bgColor = Color(0, 0, 0, 0)
    bandTxt.horizontalAlignment = Enum.TextHorizontalAlignment.Middle
    bandTxt.fontSize = 20
  end
  log(string.format("[CALL] 删除分界线 y=%s（屏幕高度的 %s%%），游玩区宽 %s，居中于 x=%s；提示=%s",
    tostring(round(DELETE_BAND_TOP)), tostring(math.floor(DELETE_BAND_RATIO * 100 + 0.5)),
    tostring(round(lineW)), tostring(round(lineCx)), DELETE_LINE_HINT))
  MergeGame.spawnRect = { l = W - PAD - 220, r = W - PAD, b = PAD, t = PAD + 80 }

  -- 槽位：中心向外（行按 |r| 升序，行内按 |x| 升序），保证召唤位置可预判
  slots = {}
  local step = BLOCK_W_MIN + GAP          -- 槽位网格按最小宽度铺，实际宽度由 findFreeSlot(w) 判定
  local fit = math.floor((stageW - BLOCK_W_MIN) / step) + 1
  local maxRow = math.floor((stageH / 2 - BLOCK_H / 2) / (BLOCK_H + GAP))
  local cols = {}
  for k = 0, fit - 1 do
    local off = k - (fit - 1) / 2
    cols[#cols + 1] = { x = off * step, d = math.abs(off) }
  end
  table.sort(cols, function(a, b)
    if a.d ~= b.d then return a.d < b.d end
    return a.x < b.x
  end)
  local rows = { { y = 0, d = 0 } }
  for r = 1, maxRow do
    rows[#rows + 1] = { y = r * (BLOCK_H + GAP), d = r }
    rows[#rows + 1] = { y = -r * (BLOCK_H + GAP), d = r }
  end
  table.sort(rows, function(a, b)
    if a.d ~= b.d then return a.d < b.d end
    return a.y > b.y
  end)
  slotRows = {}
  for _, row in ipairs(rows) do
    slotRows[#slotRows + 1] = STAGE_CY + row.y
    for _, col in ipairs(cols) do
      slots[#slots + 1] = { cx = STAGE_CX + col.x, cy = STAGE_CY + row.y }
    end
  end

  log(string.format("[CALL] MergeGame.buildLayout canvas=%dx%d stage=%dx%d slots=%d",
    W, H, stageW, stageH, #slots))
end

-- ============================== 召唤 / 删除 ==============================

-- 找落点（返回 cx, cy）：按**该图块的实际宽度**现算候选点，并强制与已有图块至少留 GAP 间隙。
-- 行与行、行内位置都是"中心向外"遍历，保持从中间往外长的观感。
function MergeGame.findFreeSlot(blockW)
  blockW = blockW or BLOCK_W_MIN
  local hw = blockW / 2
  local step = blockW + GAP
  local right = MergeGame.spawnRight or (W - PAD)   -- 生成区右边界（常驻面板会占掉右侧一条）
  local fit = math.max(1, math.floor((right - PAD + GAP) / step))
  -- 落点顺序：**从左上角开始** → 行从上到下；行内从左到右（列从左边距 PAD 起算）
  local ks = {}
  for k = 0, fit - 1 do ks[#ks + 1] = k end
  local rowList = {}
  for _, cy in ipairs(slotRows) do rowList[#rowList + 1] = cy end
  table.sort(rowList, function(a, b) return a > b end)   -- y 从大到小 = 从上到下
  for _, cy in ipairs(rowList) do
    for _, k in ipairs(ks) do
     for _, frac in ipairs(HALF_STEPS) do
      local cx = PAD + hw + k * step + step * frac
      local r = { l = cx - hw, r = cx + hw,
                  b = cy - BLOCK_H / 2, t = cy + BLOCK_H / 2 }
      -- 候选点必须整体落在舞台内且在删除线之上：否则后面 place() 的夹取会把图块挪到别处 → 压住已有图块
      if r.l < PAD or r.r > right or r.b < DELETE_BAND_TOP or r.t > H - PAD then
        -- 越界，跳过
      elseif not overlap(r, MergeGame.zoneRect) then      -- 不压删除线
        local busy = false
        for _, rec in pairs(blocks) do
          local o = rectOf(rec)
          if r.l - GAP / 2 < o.r and r.r + GAP / 2 > o.l and r.b - GAP / 2 < o.t and r.t + GAP / 2 > o.b then
            busy = true break
          end
        end
        if not busy then return cx, cy end
      end
     end
    end
  end
  -- 粗网格无解 → 16px 细网格再扫一遍：只要还有空隙就一定找得到，绝不落到已占位置
  local fine = 16
  local fy = H - PAD - BLOCK_H / 2
  while fy >= DELETE_BAND_TOP + BLOCK_H / 2 do
    local fx = PAD + hw
    while fx <= right - hw do
      local r = { l = fx - hw, r = fx + hw, b = fy - BLOCK_H / 2, t = fy + BLOCK_H / 2 }
      local busy = overlap(r, MergeGame.zoneRect)
      if not busy then
        for _, rec in pairs(blocks) do
          local o = rectOf(rec)
          if r.l - GAP / 2 < o.r and r.r + GAP / 2 > o.l and r.b - GAP / 2 < o.t and r.t + GAP / 2 > o.b then
            busy = true break
          end
        end
      end
      if not busy then
        log(string.format("[FIT] 粗网格无解 → 细网格命中 x=%s y=%s", tostring(round(fx)), tostring(round(fy))))
        return fx, fy
      end
      fx = fx + fine
    end
    fy = fy - fine
  end
  return nil
end

-- ============================== 图块池（预置 100 个图形，运行期不造图形） ==============================
-- 千星无法在运行期"造出"不存在的图形，所以 100 个图块控件**预先放在 舞台 下**（名字 图块池1..100，隐藏且在屏幕外）。
-- Lua 只做两件事：取用（改名 + 摆到落点 + 设图标/文字 + 显示）与归还（重置 + 移回屏幕外）。控件始终存在，不新建也不销毁。

local POOL_NAME = "图块池"          -- 池位命名：图块池1 .. 图块池100
local POOL_OFFSCREEN_Y = 2000       -- 归还时放到舞台中心上方 2000px（屏幕外）

-- 重置池位：名字改回 图块池N、清空文字、隐藏、移回屏幕外
function MergeGame.resetPoolEntry(entry)
  entry.rec = nil
  entry.ctrl.name = POOL_NAME .. entry.index
  entry.ctrl:SetVisible(false)
  entry.ctrl:SetAnchoredPosition(0, POOL_OFFSCREEN_Y)
  if entry.label then entry.label.text = "" end
end

function MergeGame.buildPool()
  pool, poolFree = {}, {}
  for i = 1, MAX_BLOCKS do
    local ctrl = stage and stage:GetChild(POOL_NAME .. i)
    if not ctrl then
      printerr(string.format("[POOL] 缺少池位 %s%d —— 请在「舞台」下放置 %d 个图块控件", POOL_NAME, i, MAX_BLOCKS))
      break
    end
    local entry = {
      index = i, ctrl = ctrl,
      body = ctrl:GetChild("图块底"),
      icon = ctrl:GetChild("图块图标"),
      label = ctrl:GetChild("图块名字"),
      rec = nil,
    }
    -- 监听器**只注册一次**；池位会被复用，所以闭包通过 entry.rec 取"当前占用它的图块"
    local evtDown = Enum.CursorEventType.CursorDown
    local evtDrag = Enum.CursorEventType.CursorDrag
    local handlers = {
      [evtDown] = function(r, evt) MergeGame.onBlockDown(r, evt) end,
      [evtDrag] = function(r, evt) MergeGame.onBlockDrag(r, evt) end,
    }
    local function bind(evtType, fn)
      ctrl:AddCursorEventListener(evtType, function(evt)
        local r = entry.rec
        if not r then return true end
        fn(r, evt)
        return true
      end)
    end
    bind(evtDown, handlers[evtDown])
    bind(evtDrag, handlers[evtDrag])
    bind(Enum.CursorEventType.CursorUp, function(r, evt) MergeGame.onBlockUp(r, evt) end)
    bind(Enum.CursorEventType.CursorEndDrag, function(r, evt) MergeGame.onBlockUp(r, evt) end)
    -- 图块文字：背景不透明度 0%（否则带黑底）；字号自适应（词条很长时自动缩小，下限 10）
    if entry.label then
      entry.label.bgColor = Color(0, 0, 0, 0)
      entry.label.adaptiveFontSize = true
      entry.label.minimumFontSize = 10
      entry.label.fontSize = 18
    end
    pool[i] = entry
    poolFree[#poolFree + 1] = i
    MergeGame.resetPoolEntry(entry)
  end
  log(string.format("[POOL] buildPool 就绪 %d/%d 个池位（屏幕外 y=%d、隐藏）", #pool, MAX_BLOCKS, POOL_OFFSCREEN_Y))
end

local function acquireEntry()
  local i = table.remove(poolFree, 1)      -- FIFO：先用最早归还的
  if not i then return nil end
  return pool[i]
end

local function releaseEntry(entry)
  MergeGame.resetPoolEntry(entry)
  poolFree[#poolFree + 1] = entry.index
end

-- 需求 5：召唤一个图块。termIndex 为空 = 从已解锁词条随机；placeAt = 指定落点（合成用）
-- 自检：统计场上"互相重叠"的图块对（应恒为 0；>0 就说明放置逻辑还有洞）
function MergeGame.checkOverlap()
  local list, n = {}, 0
  for _, rec in pairs(blocks) do list[#list + 1] = rec end
  for i = 1, #list do
    for j = i + 1, #list do
      if overlap(rectOf(list[i]), rectOf(list[j])) then n = n + 1 end
    end
  end
  log(string.format("[CHECK] 底板重叠对 = %d（共 %d 块，按底板矩形判定）", n, #list))
  return n
end

function MergeGame.spawnBlock(termIndex, placeAt)
  local n = count()
  if n >= MAX_BLOCKS then
    log(string.format("[LIMIT] spawnBlock rejected: blocks=%d max=%d", n, MAX_BLOCKS))
    MergeGame.updateHud()
    return nil
  end

  local key = termIndex or MergeGame.pickUnlockedKey()   -- 未指定词条：从已解锁里搜索选取一个
  if not key then
    log("[SPAWN] 没有任何已解锁词条 —— 检查 UNLOCK_SEED")
    return nil
  end
  local def = defOf(key)
  local blockW = MergeGame.widthOf(key)       -- ★ 必须先算：findFreeSlot(blockW) 要用它
  local slotIndex = nil
  local cx, cy
  if placeAt then
    cx, cy = placeAt.x, placeAt.y          -- 合成落点：允许与其它图块重叠
  else
    local fx, fy = MergeGame.findFreeSlot(blockW)   -- 按实际宽度找落点
    if not fx then
      -- 放不下：新图块会与已有图块重叠 → 不生成，只弹提示
      log(string.format("[LIMIT] 无可用空间：%d 个槽位都被占用（blocks=%d）", #slots, count()))
      MergeGame.showNotice("(No space available)")
      return nil
    end
    cx, cy = fx, fy
  end

  local entry = acquireEntry()                 -- 池化：取一个空闲池位，不新建控件
  if not entry then
    log(string.format("[LIMIT] 池位已用尽（%d 个）—— 不能再召唤", MAX_BLOCKS))
    return nil
  end

  local id = nextId
  nextId = nextId + 1
  local ctrl, body, icon, label = entry.ctrl, entry.body, entry.icon, entry.label
  local rec = { id = id, termIndex = key, ctrl = ctrl, cx = cx, cy = cy, w = blockW, entry = entry }
  entry.rec = rec
  ctrl.name = "图块#" .. id
  ctrl:SetSizeDelta(blockW, BLOCK_H)
  ctrl:SetVisible(true)
  ctrl:SetAsLastSibling()
  rec.body, rec.icon, rec.label = body, icon, label

  -- 按当前宽度重新排版：底图铺满、图标左对齐、名字占住图标右侧的剩余空间
  local labelW = blockW - PAD_TXT * 2 - ICON_W - GAP_ICON + 10   -- 名字框（名字完整显示，不做截断）
  local iconX = -(blockW / 2) + PAD_TXT + ICON_W / 2
  local labelX = -(blockW / 2) + PAD_TXT + ICON_W + GAP_ICON + labelW / 2
  if icon then
    icon:SetSizeDelta(ICON_W, ICON_W)
    icon:SetAnchoredPosition(iconX, 0)
  end
  if label then
    label:SetSizeDelta(labelW, BLOCK_H - 12)
    label:SetAnchoredPosition(labelX, 0)
    -- 按估算文字宽度决定字号：短词条维持 18；长词条按比例缩小（下限 MIN_FONT_SIZE）以**不折行**
    local usable = labelW - TEXT_INNER_PAD * 2      -- 文本框实际可用宽度
    local need = textUnits(def.name) * TEXT_UNIT_W
    local fs = 18
    if need > usable then fs = math.max(MIN_FONT_SIZE, math.floor(18 * usable / need)) end
    -- 自检：按标定值，缩到下限后是否仍放不下（>0 说明文字会溢出方块，应调大 TEXT_UNIT_W / BLOCK_W_MAX）
    -- 只记录"缩到下限仍放不下"的情况（不做截断：名字保持完整）
    if need * fs / 18 > usable then
      log(string.format("[TEXT] 名字比底板宽 key=%s units=%d need=%d usable=%d fs=%d（仅提示，不截断）",
        tostring(terms[key].id), textUnits(def.name), math.floor(need + 0.5), math.floor(usable + 0.5), fs))
    end
    label.fontSize = fs
  end
  if body then
    body:SetSizeDelta(blockW, BLOCK_H)
    body:SetAnchoredPosition(0, 0)
    -- ★ 底板宽度会随文字长度变化 → 运行时**实测**底板尺寸，重叠判定一律用实测值（不再假设 = blockW）
    if body.GetSizeDelta then
      local ok, a, b = pcall(function() return body:GetSizeDelta() end)
      if ok then
        if type(a) == "number" and a > 0 then rec.pw, rec.ph = a, b
        elseif type(a) == "table" and a.x then rec.pw, rec.ph = a.x, a.y end
      end
      if rec.pw then
        log(string.format("[FIT] 底板实测 %s x %s（我设定的是 %d x %d）", tostring(rec.pw), tostring(rec.ph), blockW, BLOCK_H))
      else
        log("[FIT] 无法读取底板尺寸（GetSizeDelta 不可用）→ 退回用设定值判定")
      end
    end
    if body.SetImage then body:SetImage(Enum.ImageSource.StaticReference, def.bodyId or 100001) end
    if def.color then
      body.imageColor = Color(def.color[1], def.color[2], def.color[3], 255)
    end
  end
  if icon and icon.SetImage then icon:SetImage(Enum.ImageSource.StaticReference, def.iconId or 100001) end
  if label then label.text = def.name end

  -- 拖拽监听已在 buildPool 里一次性注册到池位上（闭包按 entry.rec 取当前图块），这里不再重复注册

  blocks[id] = rec
  order[#order + 1] = id
  place(rec)

  log(string.format("[SPAWN] spawnBlock key=%s name=%s id=%d w=%d x=%s y=%s",
    terms[key].id, def.name, id, blockW, round(rec.cx), round(rec.cy)))
  -- 入场检查（真实测量，不再自我断言）：数出本块与场上其它块的重叠个数与总面积
  local ovN, ovA = 0, 0
  for _, other in pairs(blocks) do
    if other.id ~= rec.id then
      local a = MergeGame.overlapArea(rectOf(rec), rectOf(other))
      if a > 0 then ovN = ovN + 1 ovA = ovA + a end
    end
  end
  log(string.format("[FIT] 入场检查：底板 %sx%s @ x=%s y=%s；场上 %d 块 → 重叠 %d 个（面积 %d）",
    tostring(rec.pw or rec.w), tostring(rec.ph or BLOCK_H),
    tostring(round(rec.cx)), tostring(round(rec.cy)), count() - 1, ovN, math.floor(ovA + 0.5)))
  MergeGame.updateHud()
  MergeGame.notifyServer()
  MergeGame.checkOverlap()   -- [CHECK] 每次生成后自检重叠
  return rec
end

function MergeGame.destroyBlock(rec, reason, skipNotify)
  if not rec then return end
  for tid, s in pairs(sessions) do
    if s.id == rec.id then sessions[tid] = nil end
  end
  if virtual.holding == rec then virtual.holding = nil end
  -- 池化：不销毁控件，只重置（改名回 图块池N / 清空文字 / 隐藏 / 移回屏幕外），下次召唤复用
  if rec.entry then releaseEntry(rec.entry) end
  blocks[rec.id] = nil
  for i = #order, 1, -1 do
    if order[i] == rec.id then table.remove(order, i) end
  end
  log(string.format("[DELETE] destroyBlock id=%d reason=%s remain=%d", rec.id, tostring(reason), count()))
  MergeGame.updateHud()
  if not skipNotify then MergeGame.notifyServer() end
end

-- ★ 清除场上所有图块（清空按钮 / 需求 7）：要 debug 一键清空就看这里
function MergeGame.deleteAllBlocks()
  local n = count()
  if n == 0 then
    log("[DELETE] deleteAllBlocks count=0（场上已经空了）")
    return 0
  end
  log(string.format("[DELETE] deleteAllBlocks count=%d", n))
  local ids = {}
  for id in pairs(blocks) do ids[#ids + 1] = id end
  for _, id in ipairs(ids) do
    local rec = blocks[id]
    if rec then MergeGame.destroyBlock(rec, "clearAll", true) end   -- 逐个销毁，但只通知服务端一次
  end
  sessions = {}            -- 清掉所有拖拽会话，避免残留会话引用已销毁的图块
  virtual.holding = nil
  MergeGame.updateHud()
  MergeGame.notifyServer()
  log(string.format("[DELETE] deleteAllBlocks done remain=%d", count()))
  return n
end

function MergeGame.onClearButtonClicked()
  MergeGame.setInputMode("pointer")
  MergeGame.deleteAllBlocks()
end

-- 需求 6：图块被拖到删除区 → 删除（松手时的兜底判定，判据同样是「矩形相交」）
function MergeGame.deleteBlockByZone(rec)
  log(string.format("[DELETE] deleteBlockByZone id=%d zone=yes", rec.id))
  MergeGame.destroyBlock(rec, "zone")
end

-- ★ 需求 6（可选开关）：图块一碰到删除区就立刻删（DELETE_ON_CONTACT = true 时才走这里）
--    当前需求是"松手才删"，所以默认为 false，实际走 endDrag 里的兜底判定
function MergeGame.tryDeleteOnContact(rec)
  if not rec or not blocks[rec.id] then return false end
  if overlap(rectOf(rec), MergeGame.zoneRect) then
    log(string.format("[DELETE] deleteBlockOnContact id=%d zone=touch", rec.id))
    MergeGame.destroyBlock(rec, "zone")   -- 内部会清掉引用它的拖拽会话，所以随后的松手事件是空操作
    return true
  end
  return false
end

-- ============================== ★ 合成 ==============================

-- ★ 配方查询（就是 1+1=2）：无序对 index → combinations.bin 中的结果 index
function MergeGame.resolveMergeResult(keyA, keyB)
  return combine(keyA, keyB)
end

-- ★★ 合成触发入口：两块触碰时**唯一**调用的 function。
--    要 debug 合成就只看这里；日志固定为：
--      [MERGE] onMergeTriggered a=<key> b=<key> result=<key> source=recipe|fallback newId=<id> x=<> y=<>
--    返回新图块 rec；不合成时返回 nil。
function MergeGame.onMergeTriggered(recA, recB)
  if not recA or not recB or recA == recB then return nil end
  if not blocks[recA.id] or not blocks[recB.id] then return nil end

  local resultKey = MergeGame.resolveMergeResult(recA.termIndex, recB.termIndex)
  local source = "recipe"
  if not terms[resultKey] then
    log(string.format("[MERGE] invalid result index=%s a=%s b=%s",
      tostring(resultKey), tostring(recA.termIndex), tostring(recB.termIndex)))
    return nil
  end

  MergeGame.unlock(resultKey, "merge")   -- 合成出的新词条自动解锁（之后召唤也能抽到）

  local keyA, keyB = recA.termIndex, recB.termIndex
  local ax, ay, bx, by = recA.cx, recA.cy, recB.cx, recB.cy   -- 先存下中心（销毁后仍在，但存下来更清晰）
  local mx = clampX((ax + bx) / 2, MergeGame.widthOf(resultKey))
  local my = clampY((ay + by) / 2)
  -- ★★ 关键：先销毁 A/B，再找落点。
  --    否则 findFreeSlot 会把 A/B 自己占的位置也算成"被占" → 永远找不到空位
  --    → 只能退回中点 → 压住旁边的第三块（这就是"放置逻辑没修好"的真因）
  MergeGame.destroyBlock(recA, "merge")
  MergeGame.destroyBlock(recB, "merge")
  -- 合成结果不要落在删除线以下（带子是整幅宽，往左挪没用 → 往上抬到线之上）
  local resW = MergeGame.widthOf(resultKey)
  if overlap({ l = mx - resW / 2, r = mx + resW / 2, b = my - BLOCK_H / 2, t = my + BLOCK_H / 2 }, MergeGame.zoneRect) then
    my = clampY(MergeGame.zoneRect.t + BLOCK_H / 2 + 8)
  end
  -- 需求：新词条不能盖住在场词条 → 若中点会压到第三块，先上下挪，仍不行就另找空位
  -- 只跟"第三块"比：A/B 已在上面被销毁，blocks 里已经没有它们了
  -- 严格重叠检测：把候选矩形外扩 GAP/2 再判相交 → 连"贴住"都算被占，结果才会落到真正空旷处
  local function hitsOther(px, py)
    local r = { l = px - resW / 2, r = px + resW / 2, b = py - BLOCK_H / 2, t = py + BLOCK_H / 2 }
    for _, rec in pairs(blocks) do
      if rec.id ~= recA.id and rec.id ~= recB.id then
        local o = rectOf(rec)
        if r.l - GAP / 2 < o.r and r.r + GAP / 2 > o.l and r.b - GAP / 2 < o.t and r.t + GAP / 2 > o.b then
          return true
        end
      end
    end
    return false
  end
  if hitsOther(mx, my) then
    local moved = false
    local dyList = { BLOCK_H + GAP, -(BLOCK_H + GAP), 2 * (BLOCK_H + GAP), -2 * (BLOCK_H + GAP) }
    for _, dy in ipairs(dyList) do
      local ty = clampY(my + dy)
      local r2 = { l = mx - resW / 2, r = mx + resW / 2, b = ty - BLOCK_H / 2, t = ty + BLOCK_H / 2 }
      if not hitsOther(mx, ty) and not overlap(r2, MergeGame.zoneRect) then
        my = ty
        moved = true
        log(string.format("[MERGE] 落点被占，向上/下挪 %s → y=%s", tostring(dy), tostring(round(my))))
        break
      end
    end
    if not moved then
      local fx, fy = MergeGame.findFreeSlot(resW)
      if fx then
        log(string.format("[MERGE] 落点被占，改找空位 x=%s y=%s", tostring(round(fx)), tostring(round(fy))))
        mx, my = fx, fy
      else
        -- 需求变更：没有空位也照样合成（不取消），落点就用中点（允许与其他图块重叠）
        log("[MERGE] 没有完全空旷的落点 → 仍按中点合成（可能与其他图块重叠）")
      end
    end
  end

  local newRec = MergeGame.spawnBlock(resultKey, { x = mx, y = my })
  mergeCount = mergeCount + 1

  log(string.format("[MERGE] onMergeTriggered a=%s b=%s result=%s source=%s newId=%s x=%s y=%s",
    terms[keyA].id, terms[keyB].id, terms[resultKey].id, source, tostring(newRec and newRec.id), round(mx), round(my)))
  MergeGame.updateHud()
  MergeGame.notifyServer()
  return newRec
end

-- 两个矩形的重叠面积（不相交返回 0）
function MergeGame.overlapArea(a, b)
  local w = math.min(a.r, b.r) - math.max(a.l, b.l)
  local h = math.min(a.t, b.t) - math.max(a.b, b.b)
  if w <= 0 or h <= 0 then return 0 end
  return w * h
end

-- ★ 命中判定：与 rec 相交的图块里，选**重叠面积最大**的那个去合成。
--   需求：落点同时压到两个词条时，跟"被压得最多"的那个合成（之前是遍历到第一个就合 → 结果随机）。
function MergeGame.tryMergeOnContact(rec)
  if not rec or not blocks[rec.id] then return nil end
  local mine = rectOf(rec)
  local best, bestArea, cands = nil, 0, 0
  for _, other in pairs(blocks) do
    if other.id ~= rec.id then
      local area = MergeGame.overlapArea(mine, rectOf(other))
      if area > 0 then cands = cands + 1 end
      if area > bestArea then best, bestArea = other, area end
    end
  end
  if best then
    log(string.format("[MERGE] 选中重叠最大的词条：%s（重叠面积 %d，相交候选 %d 个）",
      tostring(terms[best.termIndex].id), math.floor(bestArea + 0.5), cands))
    return MergeGame.onMergeTriggered(rec, best)
  end
  return nil
end

-- ============================== 拖拽核心（三端共用） ==============================

-- 拖拽开始：记录指针与图块中心的偏移
function MergeGame.beginDrag(rec, px, py, touchId)
  sessions[touchId] = { id = rec.id, offX = rec.cx - px, offY = rec.cy - py, pickX = rec.cx, pickY = rec.cy }
  rec.ctrl:SetAsLastSibling()
  log(string.format("[DRAG] beginDrag id=%d touch=%s x=%s y=%s", rec.id, tostring(touchId), round(px), round(py)))
end

function MergeGame.updateDrag(px, py, touchId)
  local s = sessions[touchId]
  if not s then return end
  local rec = blocks[s.id]
  if not rec then sessions[touchId] = nil return end
  rec.cx, rec.cy = px + s.offX, py + s.offY
  place(rec, true)                       -- 拖拽中允许压到操作栏（才能拖进删除区）
  if DELETE_ON_CONTACT and MergeGame.tryDeleteOnContact(rec) then return end   -- 碰到删除区：立刻删
  if MERGE_ON_CONTACT then MergeGame.tryMergeOnContact(rec) end
end

-- 拖拽结束（= 玩家松开鼠标/手指、手柄确认键放下）：① 落在删除区 → 删除；② 否则 ★ 合成判定；③ 否则落位
-- 松开是**唯一**的合成时机（MERGE_ON_CONTACT=false）与删除判定时机（DELETE_ON_CONTACT=false）：拖动过程只跟手，不判定、不合成、不删
function MergeGame.endDrag(px, py, touchId)
  local s = sessions[touchId]
  if not s then return end
  sessions[touchId] = nil
  local rec = blocks[s.id]
  if not rec then return end
  -- 松手兜底：① 图块矩形与删除区相交，**或** ② 玩家就是在删除区上松的手
  -- ① 覆盖"图块叠在删除盘上"，② 覆盖"抓取点偏了、图块看着在盘上但矩形只擦到边"的情况
  if overlap(rectOf(rec), MergeGame.zoneRect) or pointInRect(px, py, MergeGame.zoneRect)
     or (MergeGame.panelRect and (pointInRect(px, py, MergeGame.panelRect)
         or overlap(rectOf(rec), MergeGame.panelRect))) then
    MergeGame.deleteBlockByZone(rec)
    return
  end
  if not MergeGame.tryMergeOnContact(rec) then place(rec) end
  log(string.format("[DRAG] endDrag id=%d x=%s y=%s", rec.id, round(rec.cx), round(rec.cy)))
end

-- ============================== 指针事件（手机触摸 / PC 鼠标同一路径） ==============================

local function touchIdOf(evt)
  local tid = evt.touchId
  if tid == nil then tid = -1 end
  return tid
end

function MergeGame.onBlockDown(rec, evt)
  local tid = touchIdOf(evt)
  if sessions[tid] then return true end
  local x, y = evt:GetUIPos()
  MergeGame.setInputMode("pointer")
  MergeGame.beginDrag(rec, x, y, tid)
  return true
end

function MergeGame.onBlockDrag(rec, evt)
  local tid = touchIdOf(evt)
  if not sessions[tid] then return true end
  local x, y = evt:GetUIPos()
  MergeGame.updateDrag(x, y, tid)
  return true
end

function MergeGame.onBlockUp(rec, evt)
  local tid = touchIdOf(evt)
  if not sessions[tid] then return true end
  local x, y = evt:GetUIPos()
  MergeGame.endDrag(x, y, tid)
  return true
end

-- ============================== 手柄 / 键盘：虚拟光标 ==============================

function MergeGame.setInputMode(mode)
  if mode == "virtual" then
    if not virtual.active then
      virtual.active = true
      vcursorCtrl:SetVisible(true)
      log("[INPUT] setInputMode virtual（虚拟光标已启用）")
    end
  elseif virtual.active then
    virtual.active = false
    vcursorCtrl:SetVisible(false)
    log("[INPUT] setInputMode pointer（虚拟光标已隐藏）")
  end
end

function MergeGame.drawVirtualCursor()
  vcursorCtrl:SetAnchoredPosition(virtual.x - STAGE_CX, virtual.y - STAGE_CY)
end

function MergeGame.blockAt(px, py)
  for _, rec in pairs(blocks) do
    if pointInRect(px, py, rectOf(rec)) then return rec end
  end
  return nil
end

-- 手柄确认键 / 键盘 Interact：拾取 / 放下 / 在召唤按钮上则召唤
function MergeGame.onVirtualConfirm()
  MergeGame.setInputMode("virtual")
  if virtual.holding then
    local rec = virtual.holding
    virtual.holding = nil
    local moved = (math.abs(rec.cx - virtual.pickX) + math.abs(rec.cy - virtual.pickY)) > 1
    if overlap(rectOf(rec), MergeGame.zoneRect) or pointInRect(virtual.x, virtual.y, MergeGame.zoneRect) then
      MergeGame.deleteBlockByZone(rec)
    elseif not MergeGame.tryMergeOnContact(rec) then
      place(rec)
    end
    log(string.format("[DRAG] virtual drop id=%d moved=%s x=%s y=%s",
      rec.id, moved and "yes" or "no", round(rec.cx), round(rec.cy)))
    return
  end
  local rec = MergeGame.blockAt(virtual.x, virtual.y)
  if rec then
    virtual.holding = rec
    virtual.pickX, virtual.pickY = rec.cx, rec.cy
    rec.ctrl:SetAsLastSibling()
    log(string.format("[INPUT] confirm pick id=%d", rec.id))
    return
  end
  if pointInRect(virtual.x, virtual.y, MergeGame.spawnRect) then
    log("[INPUT] confirm on spawn button")
    MergeGame.onSpawnButtonClicked()
    return
  end
  log("[INPUT] confirm: nothing under cursor")
end

-- 键盘方向键按下时立刻位移一段（数字输入要即时反馈，也让「按一下动一段」可被用例观测），
-- 按住不放时再由 OnUpdate 按 CURSOR_SPEED 持续移动
local KEY_MOVE_DIR = { forward = { 0, 1 }, backward = { 0, -1 }, left = { -1, 0 }, right = { 1, 0 } }
local KEY_NUDGE_PX = 24

function MergeGame.nudgeCursor(dir)
  local d = KEY_MOVE_DIR[dir]
  if not d then return end
  MergeGame.setInputMode("virtual")
  virtual.x = clampX(virtual.x + d[1] * KEY_NUDGE_PX)
  virtual.y = clampBarY(virtual.y + d[2] * KEY_NUDGE_PX)
  MergeGame.drawVirtualCursor()
  local rec = virtual.holding
  if rec and blocks[rec.id] then
    rec.cx, rec.cy = virtual.x, virtual.y
    place(rec, true)
  end
  log(string.format("[INPUT] nudge dir=%s cursorX=%s cursorY=%s held=%s",
    dir, round(virtual.x), round(virtual.y), tostring(rec ~= nil)))
end

-- 每帧移动虚拟光标：手柄左摇杆 + 键盘方向键（两者共用同一套位移逻辑）
function MergeGame.updateVirtualCursor(dt)
  local sx, sy = game.GetControllerLeftStickAxis()
  sx, sy = sx or 0, sy or 0
  local stickActive = math.abs(sx) > STICK_DEADZONE or math.abs(sy) > STICK_DEADZONE
  local kx = (heldKey.right and 1 or 0) - (heldKey.left and 1 or 0)
  local ky = (heldKey.forward and 1 or 0) - (heldKey.backward and 1 or 0)
  if not stickActive and kx == 0 and ky == 0 then return end

  MergeGame.setInputMode("virtual")
  local vx, vy = kx, ky
  if stickActive then
    vx, vy = vx + sx, vy + sy
  end
  local len = math.sqrt(vx * vx + vy * vy)
  if len <= 0 then return end
  vx, vy = vx / len, vy / len

  virtual.x = clampX(virtual.x + vx * CURSOR_SPEED * dt, virtual.holding and virtual.holding.w or BLOCK_W_MIN)
  virtual.y = clampBarY(virtual.y + vy * CURSOR_SPEED * dt)   -- 允许走到操作栏（召唤按钮/删除区）
  MergeGame.drawVirtualCursor()

  local rec = virtual.holding
  if rec and blocks[rec.id] then
    rec.cx, rec.cy = virtual.x, virtual.y
    place(rec, true)
    if DELETE_ON_CONTACT and MergeGame.tryDeleteOnContact(rec) then return end   -- 手柄/键盘拖到删除区：同样碰到即删
    if MERGE_ON_CONTACT then MergeGame.tryMergeOnContact(rec) end
  end
end

-- ============================== 按钮 ==============================

-- 需求变更：召唤按钮 = 打开/收起右侧「已解锁词条」面板，由玩家选一个再生成。
-- 兜底：面板控件不存在（旧存档/未导入）时不能变成死键 → 退化为"从已解锁词条里随机生成一个"。
function MergeGame.onSpawnButtonClicked()
  MergeGame.setInputMode("pointer")
  if listPanel then
    MergeGame.setListOpen(not listOpen)
  else
    log("[LIST] 面板不可用 → 退化为随机生成一个已解锁词条")
    MergeGame.spawnBlock(nil, nil)
  end
end

-- ============================== 生命周期 ==============================

function MergeGame.onInit()
  host = script.object
  log(string.format("[CALL] MergeGame.onInit host=%s", host and host.name or "nil"))
  if not host then
    printerr("[CALL] MergeGame.onInit 失败：script.object 为空，脚本没挂在控件上？")
    return
  end
  stage = host:GetChild("舞台")
  delZone = host:GetChild("删除区")
  spawnBtn = host:GetChild("召唤按钮")
  statusText = host:GetChild("状态文本")
  vcursorCtrl = host:GetChild("虚拟光标")
  clearBtn = host:GetChild("清空按钮")
  log(string.format("[CALL] MergeGame.onInit children stage=%s zone=%s spawn=%s clear=%s status=%s cursor=%s",
    tostring(stage ~= nil), tostring(delZone ~= nil), tostring(spawnBtn ~= nil),
    tostring(clearBtn ~= nil), tostring(statusText ~= nil), tostring(vcursorCtrl ~= nil)))
  MergeGame.buildPool()                  -- 先就位 100 个图块池位（预置控件，运行期不造图形）
  if script.EnableUpdate then script:EnableUpdate(true) end
end

function MergeGame.onStart()
  if not host or not stage then
    printerr("[CALL] MergeGame.onStart 中止：缺少宿主或舞台控件")
    return
  end
  MergeGame.buildLayout()
  refreshLanguage()
  log(string.format("[I18N] languageField=%s", currentLanguageField))
  vcursorCtrl:SetVisible(false)

  -- 玩家可见文案统一英文（控件名保持中文=内部标识，改了会打断 GetChild 查找）
  local function setLabel(ctrl, childName, txt)
    local c = ctrl and ctrl:GetChild(childName)
    if c then c.text = txt end
  end
  setLabel(spawnBtn, "召唤按钮文字", "Spawn block")
  setLabel(clearBtn, "清空按钮文字", "Clear all")

  -- 删除盘/清空盘改用矩形图元（100001）：它们原本是圆形图元(100002)，被拉成 220×80 的椭圆，看着是歪的
  local zoneBg = delZone and delZone:GetChild("删除区底")
  if zoneBg and zoneBg.SetImage then zoneBg:SetImage(Enum.ImageSource.StaticReference, 100001) end
  local clearBg = clearBtn and clearBtn:GetChild("清空按钮底")
  if clearBg and clearBg.SetImage then clearBg:SetImage(Enum.ImageSource.StaticReference, 100001) end

  -- 召唤按钮：点击召唤（需求 5）
  spawnBtn:AddCursorEventListener(Enum.CursorEventType.CursorClick,
    function(evt) MergeGame.onSpawnButtonClicked() return true end)

  -- 清空按钮：一键清除场上所有图块（需求 7）
  clearBtn:AddCursorEventListener(Enum.CursorEventType.CursorClick,
    function(evt) MergeGame.onClearButtonClicked() return true end)

  -- 确认键 / 方向键（手柄 + 键盘虚拟光标）
  for _, name in ipairs(KEY_CONFIRM) do
    pcall(function() host:AddKeyEventListener(name, function() MergeGame.onVirtualConfirm() return true end) end)   -- 不支持的事件类型不应中断初始化
  end
  -- 方向键（键盘虚拟光标）。注意：必须用 local d 捕获，否则所有闭包共享同一个 dir
  -- （Lua 的 for 循环变量只有一个实例，闭包会拿到最后一次迭代的值 → 全部按键都写同一个方向）
  for dir, base in pairs(KEY_MOVE) do
    local d = dir
    pcall(function() host:AddKeyEventListener(base .. "Down", function() heldKey[d] = true MergeGame.nudgeCursor(d) return true end) end)   -- 不支持的事件类型不应中断初始化
    pcall(function() host:AddKeyEventListener(base .. "Up", function() heldKey[d] = false return true end) end)   -- 不支持的事件类型不应中断初始化
  end

  -- 开局解锁基础词条（之后每合成出一个新词条都会自动解锁）
  for _, k in ipairs(UNLOCK_SEED) do MergeGame.unlock(k, "seed") end
  MergeGame.buildList()                  -- 右侧搜词面板（点一行生成该词条）
  -- 需求变更：去掉 Spawn block 按钮，搜词面板**常驻**；生成区右侧让出面板宽度
  if spawnBtn then
    pcall(function() spawnBtn:SetVisible(false) end)
    pcall(function() spawnBtn:SetActive(false) end)   -- 真机按钮可能只认 SetActive(false)
  end
  MergeGame.spawnRight = W - PAD - PANEL_W - 10
  MergeGame.setListOpen(true)

  -- 开局预置图块
  for _, key in ipairs(PRESET_DEFS) do
    MergeGame.spawnBlock(key, nil)
  end

  -- 虚拟光标初始落在第一块上（手柄/键盘玩家一上来就能按确认键拾取）
  virtual.x, virtual.y = slotPos(1)
  MergeGame.drawVirtualCursor()
  MergeGame.updateHud()
  log(string.format("[CALL] MergeGame.onStart canvas=%dx%d blocks=%d max=%d templateIndex=%d",
    W, H, count(), MAX_BLOCKS, TEMPLATE_INDEX))
end

function MergeGame.onUpdate(dt)
  if not loggedUpdate then
    loggedUpdate = true
    log(string.format("[CALL] MergeGame.onUpdate dt=%s", tostring(dt)))
  end
  levelTime = levelTime + (dt or 0)          -- 提示计时（用 dt 累加，不依赖关卡时间）
  MergeGame.tickNotice()
  MergeGame.updateVirtualCursor(dt or 0)
end

function MergeGame.onDestroy()
  log("[CALL] MergeGame.onDestroy")
end

-- ============================== 外部 UI / Wiki 调用入口 ==============================
-- Miliastra 当前 Lua API 没有文档化的 editable textbox 输入事件；如果你之后用
-- Wiki/其它控件脚本取得搜索字符串，可通过 Script:Invoke 调这些全局函数。
function SetSearchQuery(query) return MergeGame.setSearchQuery(query) end
function ClearSearchQuery() return MergeGame.setSearchQuery("") end
function SetTermLabelFilter(label) return MergeGame.setListLabelFilter(label) end
function JumpTermPage(page) return MergeGame.listJump(page) end
function ShowTermHint(termIdOrIndex) return MergeGame.showHint(termIdOrIndex) end
function GetTermHintText(termIdOrIndex) return MergeGame.getHintText(termIdOrIndex) end

-- ============================== 生命周期绑定 ==============================

function OnInit() MergeGame.onInit() end
function OnStart() MergeGame.onStart() end
function OnUpdate(dt) MergeGame.onUpdate(dt) end
function OnDestroy() MergeGame.onDestroy() end
