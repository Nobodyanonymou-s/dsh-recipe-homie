# dsh-recipe-homie 技术文档

把老菜谱书（OCR）变成一套**能替你决定吃什么**的本地工具：查菜谱、记口味、排菜单、算采购清单、随机摇一桌。

零第三方依赖，不联网。作为 DSH 插件运行时只依赖 `ctx.tools.register` / `ctx.effect`。

## 数据从哪来

**菜谱是原材料，不是产品。** 仓库不含完整菜谱数据——数据派生自编者藏书 OCR，不分发。仓库带的是：

- 处理管线：`src/parse.ts`（OCR Markdown → 菜谱记录）→ `src/lexicon.ts` + `src/ingredients.ts`（原料归一、斤两→克）→ `src/enrich.mjs`（营养/难度/份量）→ `src/integrate.mjs`（合成 `data/recipes.processed.jsonl`）
- 示例语料：`recipe-homie/data-sample/`（180 道：11 个省级分册 + 南北 + 大众 + 国际；克隆即用）；完整库自备书源跑 `build → integrate`

插件和查询层按 mtime 自动读最新的数据文件，重建库不必重启宿主。

数据层闸门（0.7.3）：`data:integrate` 会把 OCR 点线切开（`番茄酱……………………一两半` → 名 + 量）、把误入用料表的整页目录/做法句清出去（计数与样例写进 `processed-report.json` 的 `cleanup`），并给无计量行标 `amountMissing`（`absent` = 原文没写 / `unparsed` = 版面丢了）——不静默填空。三层评测 `tools/eval-three-layer.mjs` 把这三条（D-3b/D-3c/D-4）和红线一起挂进 `pnpm check`。

## 十一个工具

| 工具 | 干什么 |
|---|---|
| `recipe_search` | 按食材/菜系/类别/技法/口味/关键词找菜；默认按画像滤掉过敏原、主料级忌口、做不了的技法；配料级忌口的命中带「免 X 版」 |
| `recipe_get` | 取完整原文：原始斤两（附克数）、分步做法、特点、出处页码、蛋白/份量；顺带告诉你上次做过没 |
| `profile_show` | 看画像：人数、长期喜恶、过敏、生效中的周期需求、技能设备、想吃的、冰箱剩料 |
| `profile_update` | 改画像（长期偏好 / 周期需求），也能记下「想吃」和随口一句 |
| `cook_log` | 记一顿真做过的饭：好吃 / 还行 / 别再做了，以及剩了什么 |
| `plan_week` | 排 1–7 天菜单 + 采购清单；每天末尾给当日合计（蛋白/热量对着天级目标）；支持精力档位、`intent: fast/learn`、自动扣冰箱剩料 |
| `menu_shuffle` | 随机挑战：按画像筛范围后摇一桌；一局只有两次机会，用完转「问原因」 |
| `recommend` | 推荐是一等工具：固定 3 个候选让用户挑，每道带「为什么推它」、时间、主辅料种类数、蛋白/人；候选间技法或蛋白来源有差异；同一请求结果稳定，不占摇的次数 |
| `cook_rescue` | 太累/太晚/不想动时的退路：三道半小时内、有蛋白、少预制依赖的菜，外加「不做也行」 |
| `show_card` | 把定好的一桌压成一张「板书」卡片，可钉在右侧栏当菜谱/采购清单用 |
| `cook_teach` | 互动式学做菜：一次只教一步，给「做 / 为什么 / 怎么判断 / 注意」并反问一句；开课、推进、记反馈、收尾都落盘，换会话也接得上 |

`plan_week` / `menu_shuffle` / `recipe_search` 都接受 `intent: "fast" | "learn"`：`fast` = 饿的晚上（≤35 分钟、好上手）；`learn` = 学菜的晚上（时间上限 180 分钟、放开 learn 档，hard 档仍要画像允许）。优先级：显式 `maxMinutes` > `energy` > `intent`。`recommend` 的 `scene: "hungry" | "daily" | "learn"` 与之同义。

**食材种类预算（人少不铺张）**：`plan_week` / `menu_shuffle` / `recommend` 都按人数缩放「主辅料种类数」的软预算——1–2 人日常偏种类少的菜（同一种料用量可以多，剩的是同一件东西，好保存），5 人以上或 `occasion: "banquet"` 放开；只数主辅料（蔬菜/肉/水产/菌菇/干货/蛋奶/豆制品），调料粮油不计；只调排序不筛池子。

## 工具契约（三层）

工具返回什么拆成三层（`src/index.ts` 的 `output(schema, render, presentationMeta)`）：

| 层 | 给谁 | 是什么 |
|---|---|---|
| `execute()` 返回值 | 程序 | 结构化 canonical value，由 `output.schema` 声明并校验 |
| `output.render(args, value)` | 模型 | 唯一的自然语言文本，模型不从返回字符串里猜字段 |
| `output.presentationMeta(args, value)` | 浏览器 | 卡片 meta；**必须是纯函数**（可回放、不做 I/O、不读时钟），缺失或结构不对时回退 generic 而不是白屏 |

**零命中是正常领域结果，不是错误。** `recipe_search` 找不到时返回
`{ hits: [], neighbors, hint: { code: "no_hit" | "no_anchor" | "all_blocked", text } }`；
`recipe_get` 取不到时返回 `{ found: false, recipe: null, suggestions, hint }`。
只有基础设施故障（读不到数据文件、内部异常）才 throw。近邻是纯函数：无随机、无时钟，同输入同输出。

> ⚠️ **宿主的 schema 子集**：`output.schema` 的 `type` 必须是单个类型字符串（**不支持 `type` 数组**），
> `oneOf` 不能和 `properties/required/additionalProperties/items/enum/const` 并列；可空字段写成
> `oneOf: [{ type: "X" }, { type: "null" }]`。超出子集时宿主会拒绝工具注册、插件整体不激活
> （而本地校验器可能仍然全绿）。`tools/contract-test.mjs` 按宿主同口径校验。

## 客户端卡片

DSH 里有三条路，按代价从低到高：纯文本（默认）→ **客户端 toolview 卡片**（本插件采用：Host 把 `presentationMeta` 持久化到 `tool/result.meta`，浏览器侧按工具名在 keyed slot `tool.call.toolview` 注册组件渲染）→ 独立页面/侧栏。

容易踩的坑：**内置 Web Client 不消费 `presentCall`/`presentResult`**——要卡片必须自己提供浏览器半边（`src/client/index.ts`，编译为 classic script `lib/client.js`，手写 `React.createElement`、无 JSX）。

卡片数据有界（用料 24、步骤 20、搜索 12 条，长字符串截到 220 字）；零命中分支不发空搜索卡（`presentationMeta === null`，回退文本）。

现有六张卡：菜谱卡、检索卡、周菜单卡（含折叠采购清单）、随机挑战卡、退路卡、板书卡。

## 照顾是怎么落进代码的

不是把文案写温柔，是几件可执行的事：

- **记性**（`src/state.ts` + `cook_log`）：`never` 的菜永久不再出现；`loved` 加权；近期做过的降权；「想吃」进 `wants`，规划时优先落位，排不进去时直说，不装没看见
- **退路**（`src/care.ts`）：精力 `tired` 只收 35 分钟内的；`cook_rescue` 只从已过画像过滤的候选里挑；菜单末尾永远有一句「哪天不想做就顺延，菜单是备选不是任务」
- **不浪费**：`cook_log` 记的剩料进「冰箱里还有」，下次采购按克数扣掉；份量够两顿的菜提示带饭
- **桌上的人**：有小孩且菜里有辣椒 →「孩子那份先盛出来」；孕期 + 含酒/硝水 → 给具体动作；低盐周期 →「盐比原方减三分之一，起锅前尝一下」

三条底线写在工具描述里：不评价用户的选择、不算连续天数、用户说不做就接受。

## 代码结构

```
data/recipes.processed.jsonl   菜谱（原文 + 归一原料 + 营养/难度/份量）
src/lexicon.ts                原料本体：标准名 ← 异名/形态词/修饰词
profile.json                   用户画像：长期偏好 + 有窗口的周期需求
```

| 文件 | 职责 |
|---|---|
| `parse.ts` | OCR Markdown → 菜谱记录，忠实原文 |
| `lexicon.ts` | 原料标准名、别名、上位类、过敏原 |
| `ingredients.ts` | 名称归一、分量→克、营养估算（优先成分表导入值） |
| `enrich.mjs` | 派生层：蛋白/碳水/热量、份量人数、技法难度、过敏原 |
| `query.ts` | 倒排 + BM25；只依赖数据文件，可独立复用 |
| `profile.ts` | 画像读存、周期生效判断、约束解析、单菜打分 |
| `planner.ts` | 菜单规划、采购清单、随机挑战 |
| `index.ts` | DSH 工具层（不碰 UI/网络） |

## 原料归一

1. **形态词**去掉：末/片/丝/块/粒/条/段/汁/泥/茸/丁（`姜末`→`姜`）
2. **修饰词**去掉：熟/生/鲜/干/水发/净/瘦/肥/嫩/老/大小（`水发香菇`→`香菇`）
3. **别名表**：`冬菇`→`香菇`、`绍酒`/`料酒`/`花雕`→`绍酒`
4. **后缀兜底**：没见过的鱼种/蔬菜/肉按 `/鱼|虾|蟹|菜|肉|菇/` 归大类，保证采购清单不漏

三条变体原则：**部位不同就分开**（五花肉≠里脊）、**工艺不同就分开**（玉兰片≠鲜笋）、**同物异名就合并**（绍酒=料酒=花雕）。

## 单位

- 市制十两制：1 斤=500g、1 两=50g、1 钱=5g、1 分=0.5g；`一两五钱`→75g
- 只/条/个：知道单重就折算（鸡蛋 50g、蛋清 33g），不知道就保留个数，**不猜**
- `适量`/`少许` 不折、不进采购量，只在原文里保留
- 「约耗 X」的油按耗去的量计（不是整锅），未标的按整锅 15% 附着兜底

## 营养口径（粗估，用于排序和提示，不是营养标签）

- 蛋白/脂肪/碳水逐条食材取值：优先《中国食物成分表》标准版第 6 版的结构化数据（社区整理、LLM 识图校正版，导入到 `src/nutrition-ref.ts`；**识图校正可能有错，个别条目与纸质原表有出入**），没覆盖的回落到类目默认值
- 热量 = 蛋白×4 + 碳水×4 + 脂肪×9；湿淀粉按干物质 0.35 折算
- 营养计算按成分表可食部%（整鸡 63%、鳙鱼 61% 等）；配料表原文克数仍是毛重照登
- 份量：按各类食材「够几个人」取最大值，2–8 人

孕期/肾病这类需要精确营养的场景请以医生和食物成分为准。

## 画像：长期 vs 周期

```jsonc
{
  "longTerm": {
    "likes":    [{ "target": "猪肉", "weight": 2 }],
    "dislikes": [{ "target": "大蒜", "hard": true }],   // hard = 忌口（两级：主料级换菜，配料级省去）
    "allergies":[{ "target": "虾", "allergen": "甲壳类" }],
    "diet":     { "noPork": false, "vegetarian": false }
  },
  "periods": [
    { "label": "备赛", "preset": "fitness", "start": "2026-10-01", "end": "2026-12-31",
      "goals": { "proteinPerServing": 35, "proteinPerDay": 130 } }
  ],
  "skills": { "confident": ["蒸","煮","炒","煎","焖","焗","烤"], "avoid": ["炸"] }
}
```

- **长期**：一直不喜欢、过敏、素食——永久生效
- **周期**：健身、减脂、孕期、低盐、有小孩、素食阶段——必须带 `start/end`，过期自动失效但不删除（留痕好复盘）；周期里的安全类排除（孕期避硝水/绍酒等）一律硬拦
- 内置模板（`presets.json`）：`fitness` `fat_loss` `pregnancy` `low_salt` `low_fat` `kids` `vegetarian`
- `goals` 支持**天级目标** `proteinPerDay` / `kcalPerDay`，供每日总盘子对账；没有时回退「每餐目标 × 餐数」
- 技能决定难度门槛：`confident` 里没有「炸」，费工菜就不进菜单
- 忌口两级语义：**主料级换菜**（该原料在本菜主类目克数前二，或 ≥ 全菜 15%；克数缺失保守算主料），**配料级照常推荐但省去该料**（「免 X 版：省去 X（约 N g）」，采购清单自动剔除）；**过敏不适用两级**——任何含量任何做法都硬拦
- **调料级减量（0.7.3，R2c）**：低盐这类「烹饪可调」的限制**不拦菜、不换菜**——`presets.json` 的 preset 用 `reduceCanon` 声明调料（低盐的酱类/腐乳/鱼露等），`plan_week` 末尾按菜单里实际调料克数给减量建议（如「金边白菜：盐 6g + 酱油 20g，约 3g 盐/人——酱油/盐减半或换低钠版」）
- 硬忌口按食材家族生效：忌「大蒜」同株的蒜苗/青蒜一并算
- **画像热插拔（0.7.1）**：`profile.json` 存盘即生效——每次工具调用按 mtime 判断，变了整份重载、planner 随之重建，不用重启宿主；读坏 JSON 会退回默认画像（不抛错）

## 规划规则（`planner.ts`）

1. **叶菜只在前 2 天**，之后换根茎/瓜/菌菇/豆制品（一次买菜撑不了一周）
2. **肉、水产一次买够**，按整块/整只算，回家分装冷冻；采购清单凑整到可买份量（青菜 50g→300g），熟制原料标「买现成的」
3. **同一顿饭不重复同一主料**；同一道菜整周不重复；同一主料不连着两天当主菜
4. 蛋白不够时补一个蒸蛋/豆腐小菜，而不是硬加一道大荤
5. **素菜分型配比**：绿叶 / 根茎瓜果 / 菌菇笋 / 蛋豆制品；前两天优先绿叶，之后根茎瓜果；一张菜单里非笋菇素菜 ≥2 道
6. **甜菜守卫**：甜菜类的荤甜菜/甜汤不进任何池；素甜菜只计供给口径，菜单永远不排
7. **每日总盘子**：每天末尾一行「蛋白 Xg（目标 Yg，差 Z）· 热量 K kcal」——目标优先取天级，否则每餐 × 餐数
8. **早餐另配**：语料不含早餐，不硬造菜谱；render 给固定模板（蛋白 + 主食），按周期加一句
9. **采购归并（0.7.5）**：买的时候「一样东西一份」——猪肉的不同切法（猪瘦肉/通脊/前后腿…）并成一条「猪肉」（上肉或纯瘦肉都行），非调味植物油（花生油/菜籽油/豆油/生菜油…）并成「植物油」；**肉末/绞肉/肉馅不并**（能现买，清单上单列一行，0.7.10）；猪油/香油/葱油/黄油这类有风味或不同物的不并，清单上一行只出现一次
10. **选菜目标：食材种类少、花样多（0.7.6）**：主辅料层面「已经买过的料再用一次」加分、「引入新材料」减分；花样按当天技法/口味/菜系算，同一天不重复同一种（免一桌菜一个味）。做法是给候选重排后在前 6 名里随机，随机感还在，但不再乱铺料
11. **调料分两级（0.7.7）**：油盐糖酱油料酒（含味精/醋/酒、所有油脂）当「**家里常备**」——清单里只写用量，不算要买的东西；淀粉归粮油干货；其余调料（豆瓣酱/豆豉/花椒/干辣椒/香糟/八角…）单独一组「**其他调料（家里没有的再买）**」，看家里情况添
12. **肉的样数（0.7.10）**：人少时整张菜单 2–3 样肉（猪肉类算一家：猪肉/肉末/火腿/腊肉…只算一样），同一块肉第三次出现开始明显压分；人多时看场景——宴请放到 4–6 样，日常还是按好做收敛。别把 3 天菜单铺成 5 样肉
9. 默认剔除宴席菜、野味、贵价干货（画像里可放开）；`recipe_search` 默认走同一套厨房排除，用户点名的词不挡，`respectProfile=false` 全放开
10. **采购量 = 原方 servingsBase 量**：下锅的就是原方，「吃一半带饭」由菜单文案承载，不按人数折半买
11. 周期打分只改权重不改排除：长期 likes 权重高于周期 preset（减脂期猪/牛不会被挤成 0）；`lowFat` 时瘦部位加分、高脂部位强降权；单菜超每餐热量目标 2.5 倍直接出局；`avoidMethods` 同时比对技法与口味（「减脂避糖醋」生效）
12. **单人份量**：不出现「做 ×0.2 份」。按原方 N 人份做、说清怎么吃（scale 0.3–0.8 →「吃一半、另一半明天带饭」）

## 随机挑战

先按画像筛范围，再按「几菜几肉」摇（2–3 人默认 1 菜 1 肉）。**一局只有两次机会**：初摇 → 再摇一次（返回值说明这是最后一次）→ 第三次调用 `closed: true`、只给问原因的 hint（累/没胃口/缺食材/没灵感）和「不做也行」的退路。想再摇只能重新开一局（计数清零）。

## 右侧栏「菜谱」页签

卡片不只在对话里：Web GUI 里注册了一个右侧栏页签，任何工具卡出结果都会自动展开它（也能点卡片的「钉到侧栏」手动开）。

- **内容从会话日志派生**：每次渲染都扫本会话 `tool/result` 上的 `presentationMeta`，不另存副本——刷新、重开都在，也不会和对话里的卡对不上
- **按最新结果切主视图**：`show_card` 板书 / `plan_week` 多天菜单 / `recommend` 推荐 / `menu_shuffle` 摇桌 / 菜卡 / 检索结果 / 退路，哪个是最近一张就显示哪个；空态显示「还没有结果」
- **默认弹（0.7.4）**：任何结果卡出现都自动打开页签；`callId` 存 localStorage，同一次结果只弹一次，翻历史/刷新不重复
- **样式（0.7.4）**：面板用容器查询自适应宽度（窄侧栏与宽停靠两种排法）、`:focus-visible` 焦点环、滚动容器 `overscroll-behavior: contain` + `scrollbar-gutter: stable`；多天菜单按天分区、采购清单可折叠
- **多天菜单能直接照着做（0.7.5）**：菜单卡里每道菜带完整「用料 + 做法」，点开某道菜就地摊开——不用再回对话里逐道取详情；采购清单里的猪肉/植物油已按「买一次」归并

## 左侧栏「菜谱台」面板（0.9.x）

> 0.9.1 修 0.9.0 的时序 bug：`webServer` 是可选服务，apply 时可能还没 provide；0.9.0 用 `ctx.get('webServer')` 取一次，取不到就永久跳过，装到 Web 宿主上 `/homie/api/*` 全 404。现在改用 `ctx.inject(['webServer'], cb)`：服务就绪即注册，撤走即清理，headless 宿主没有它也不影响工具。
>
> 0.9.3 修语料：不再在运行时给「借做法」加附注，直接把现有语料改干净（见「已知边界」第一条）。

左侧栏「面板」列表里多一个**菜谱台**（锅形图标）：点开占满主视图，跨会话，是个做饭工作台；顶栏「← 返回会话」回聊天。

- **首页**：画像（人数 / 周期 / 过敏 / 硬忌口 / 饮食方式）、库存道数、想吃的、冰箱剩料、上次排的计划；三个快捷按钮：摇一桌 / 挑三道 / 排菜单
- **找菜**：关键词 + 快/学/都行 → 命中列表 → 点一条进详情（用料、做法、上次做过 / 念叨过）→ 返回继续翻
- **排计划**：天数（1/3/7）+ 精力（累 / 正常 / 有劲）→ 出的是与对话里同一张菜单卡（含采购清单），生成即落 `last-plan.json`
- **数据面**：`/homie/api/*`（bootstrap / search / recipe / plan / shuffle / recommend / teach/*），挂在宿主**已有**的 `ctx.webServer` 上——同源、同进程，不另起服务；headless 宿主没有 `webServer` 就自动跳过，工具不受影响
- **口径唯一**：检索 / 详情 / 排菜单 / 摇桌 / 推荐 / 教学都调用工具同一份 `execute`，面板与对话不会各说一套
- **root scope**：面板不绑会话，所以自己取数；想让对话知道面板里定下的东西，仍走工具或落盘（`last-plan.json`、`lessons.json`）——客户端不能往会话日志写事件
- **离线验证**：`node tools/panel-dev-server.mjs --port 8792` 起纯 node 的同一份协议；`node tools/panel-smoke.mjs` 用假宿主验证 11 条路由与返回形状（含 404/405/跨站 403）

## 互动式学做菜（0.10.0）

老菜谱的步骤是「1970 年代馆子菜」的压缩写法——「油八成热」「烧至酥烂」这类判断，对不常下厨的人等于没写。`cook_teach` 把每一步补成四段，并且**一次只推进一步**，等用户回话再继续：

| 字段 | 内容 |
|---|---|
| 做 | 这一步具体干什么（口语一句） |
| 为什么 | 为什么这么干（火候/顺序的道理） |
| 怎么判断好了 | 可观察的信号（颜色、声音、软硬、时间） |
| 注意 | 最容易失败在哪 |
| 反问我一句 | 让用户回一句，确认节奏（每步轮换，不重复） |

- **动作**：`start`（菜名或 id，`mode=quick` 只取前 4 步）→ `next` → 用户说咸了/糊了就 `note`（给可执行的补救：加糖/关火/加盖焖）→ 问为什么用 `ask` → 做完 `finish`（记 loved/ok/never）
- **跨轮次**：课程状态落 `<stateDir>/lessons.json`（当前课 + 最近 20 节历史），换会话接着说；开课时把步骤快照下来，语料热重载也不影响正在上的课
- **规则生成**：四段提示来自技法词表（焯水/炸/蒸/炖/勾芡/爆香/收汁/上浆/刀工…），不靠模型现编；没命中的步骤回退通用提示
- **对话卡**：每步在对话里渲染成一张教学卡（`cook_teach` toolview），和菜卡同一套样式
- **面板 API**：`GET /homie/api/teach/status`、`POST /teach/{start,next,note,finish}`，任何前端/桌宠都能读同一份课程状态

## 桌宠联动（大肥鱼）

让大肥鱼在教学的节点上开口 / 播动画。**0.12.0 起零配置**：同一个 DSH profile 里装了 `dsh-pet`（且处于启用状态），装上本插件、重启 DSH 就自动接通——不用写 `pet.json`、不用进插件页；没装 dsh-pet 的主机一个请求都不发、一声不吭。要关：`pet.enabled: false`。

首次接通时桌宠会说一句上线问候（只说一次，标记落在 `<stateDir>/pet-greeted`），之后就是主会话里「跟一句」和定时「提一句菜」；右键菜单「学做菜」和桌宠聊天框接教学默认**不**开，见下面的「两级默认」。

### 推荐：`dsh-pet`（社区主力版，npm 包 `dsh-pet`）

它把对外接口挂在 DSH 自己的 Web 服务上（`/dsh-pet-7340` 前缀，只监听本机），按它的公开契约「写气泡 → 点播动画」：

```yaml
pet:
  enabled: true
  kind: "dshpet"          # auto = 先探 dsh-pet，再探 dsh-dafeiyu
  petId: "main"           # 多开时指定哪只
  surface: "any"          # web / desktop / both / any：跟着桌宠当前显示模式走
  speak: true             # 气泡同时念出来（只在 surface 写死 web / desktop 时出声）
  menuLabel: "学做菜"     # 右键「更多」里的入口，空字符串 = 不注册
  chat: true              # 桌宠聊天框里的「教我做 X」接到教学引擎
  react: true             # 主会话里找菜/排计划/摇菜时，桌宠跟一句
  nudgeMinutes: 45        # 多少分钟提一句库里的菜（0 = 不提，不配图）
  actions:                # 动画池名字，空 = 这个节点不播（气泡反正会带说话动画）
    start: ""
    step: ""
    done: ""
    note: ""
```

#### 两级默认（0.12.0）

`pet.enabled` 是三态：**不写 = 自动**（探测到 dsh-pet 就开）、`true` = 强开全功能、`false` = 关。随模式变的只有下面这几个字段，你显式写的（插件配置或 `pet.json`）永远优先：

| 字段 | 自动（默认） | `enabled: true` |
|---|---|---|
| `menuLabel` | `""` 不注册右键菜单 | `"学做菜"` |
| `chat` | `false` 不挂聊天钩子 | `true` |
| `react` | `true` 主会话里桌宠跟一句 | `true` |
| `nudgeMinutes` | 45 | 45 |
| `greet` | `true` 首次接通说一句上线问候 | 不问候（`greeted: "skipped"`） |
| `kind` / `petId` / `surface` / `speak` / `timeoutMs` / `actions` | 两种模式相同 | 同左 |

自动模式的「门」看两样：dsh-pet 在宿主上暴露的 `petApi7340` 服务，或 loader 里已加载且未禁用的 `dsh-pet` 条目——任一命中就开；两者都没有就全静默。

- 基址不用填：插件从 `webServer` 的 origin 自动推出 `http://127.0.0.1:<port>/dsh-pet-7340`
- **surface 必填**：实测 `broadcast` / `anim` 都要求 `surface`；`any` 跟随桌宠当前显示面（web 或 desktop），写死 `web` 而桌宠在 desktop 模式会被拒 `pet-not-displayed`
- **`speak: true` 只在 `surface` 写死 `web` 或 `desktop` 时出声**；`any` / `both` 下只弹气泡不念（dsh-pet 只给 web/desktop 写 voiceTo）
- 它的失败也是 **HTTP 200 + `{ok:false, reason}`**，桥必须解 JSON 看 `ok`，不能只看状态码
- **不抢锁**：dsh-pet 的 `/lock` 是「这只桌宠正被占用」的冻结信号（渲染端会把宠物定住、挡住用户点它/聊天），只有它的「吃白饭」小游戏或别的插件会去拿，用户聊天不拿。没锁时 `/broadcast` 直接放行；真被占着只会回 `lock-required`，跳过这轮就行——教学提示不该为此把桌宠按死
- **右键菜单**：注册 `{owner:"recipe-homie", labels:["学做菜"], target:"both"}`，并自己长轮询 `GET /menu/events?owner=recipe-homie&wait=9000`（契约：`{ok:true, events:{"学做菜": petId|null}}`，`null` = 没被点；owner 没注册是 `{ok:false, reason:"unknown-owner"}`，**不是**点击）。有正在上的课就播当前这一步，没有就提示去对话里开课
- **长轮询的超时必须大于服务端的 wait**（服务端 wait 上限 10s）：客户端提前掐断连接后，服务端那个 waiter 还挂着，之后到来的点击会被它吃掉、回给已经关掉的 socket——症状是「点了学做菜没反应」。所以轮询单独用 15s 超时，`timeoutMs`（默认 1.2s）只管普通请求
- 菜单项只活在 dsh-pet 进程内存里：DSH / 桌宠重启后要重新注册。插件会自己补——启动时 `POST /menu/item` 失败就按 1s 起翻倍退避重试；轮询发现 `unknown-owner` 也会补一次
- 完整契约见 dsh-pet 仓库的 `API.md` / `openapi.yaml`（npm 包里不带这两份，去仓库看）

### 在桌宠聊天框里学做菜（0.11.0）

dsh-pet 的聊天框本来就是它自己的闲聊；打开 `pet.chat` 后（自动模式默认**不**开——要开写 `pet.chat: true`，或 `enabled: true` 走全功能），**带教学意思的话会被转到本插件**，其余照旧交给它：

| 你在桌宠聊天框里说 | 会发生什么 |
|---|---|
| `教我做清氽丸子` / `我想做龙井虾仁` | 开课，桌宠按第 1 步讲（做法 + 为什么 + 怎么判断），结尾让你回「下一步」 |
| `下一步` / `继续` | 推进到下一步；最后一步讲完会问你这顿怎么样 |
| `咸了` / `糊了` / `没熟` | 给补救，并保留你原话里的症状 |
| `做完了` / `完课，好吃` / `以后别做了` | 收尾并把评价记进 `cook_log`（好吃/还行/以后别做） |

实现只用一个钩子：dsh-pet 暴露的 `petApi7340.memory.register({id, recall})`。`recall` 在它调用模型**之前**拿到 `{system, history, userText}`，返回 `{system, userText}` 只覆盖这一轮的输入；原话仍由它自己写进 `memory.json`，配图/动作/历史逻辑都不动。**不改它的配置文件、不打补丁、不接管存储**。没有正在上的课、或你说的是普通闲聊时，`recall` 直接返回 `undefined`，一个字都不改。

> dsh-pet 只保留**一个**第三方 memory provider：如果别的插件也注册，后注册的生效（我们的钩子会在卸载时自行撤回）。

### 首次问候 + 主会话里的反应 + 碎碎念提菜

- `pet.greet`（自动模式默认开）：装好后第一次探到桌宠，说一句「菜谱台上线啦～想学做菜就在对话里说「教我做 X」，我一步一步念给你听～」；广播成功后在 `<stateDir>/pet-greeted` 落标记，之后不再说。想再看一次就删那个文件；`greet: false` 关掉
- `pet.react`：主会话里找菜、取做法、排计划、摇菜、推荐、端菜上桌时，桌宠跟一句（「找到 3 道，先看『X』？」「3 天菜单排好了」），20 秒内最多一句，不影响任何工具结果。
- `pet.nudgeMinutes`：每隔这么久，桌宠提一句库里的菜（「我想吃『清氽丸子』……」「你帮我尝尝嘛」这种桌宠口吻），**只回文字、不配图**；`0` = 关掉。

这两样自动模式默认都开着。

**dsh-pet 自己的配置文件不用动**：`~/.dsh/profiles/desktop/node_modules/dsh-pet/assets/config.jsonc`（默认）和 `~/.dsh/dsh-pet/main-config.jsonc`（用户覆盖）管的是宠物、人设、动画池、表情包；第三方菜单项**不在**里面，是靠上面的 HTTP 接口运行时注册的。`~/.dsh/dsh-pet/logs.txt` 是它的排障日志，`main-animation/`、`memes/` 是素材目录——都跟本插件无关。

### 配置写在哪儿

**零配置（0.12.0 起）**：什么都不用写，`pet.enabled` 不写就是自动。要改行为再配，两条入口任选其一：

1. **文件后门**：在 `dataDir` 的**上一级**（也就是 `profile.json` 同目录）放 `pet.json`，字段覆盖插件配置，读坏/不存在都退空对象，重启后生效。只想关掉：

   ```json
   { "enabled": false }
   ```

   要全功能（右键菜单「学做菜」+ 聊天框接教学）：

   ```json
   { "enabled": true }
   ```

   自动模式但想多一条右键菜单：

   ```json
   { "menuLabel": "学做菜" }
   ```

2. **插件管理页**：DSH 设置 → 插件 → 找到 `dsh-recipe-homie` → 配置。如果这一行没有「配置」按钮（插件是手工挂进 profile 的，没有表单），就用上面第 1 条。

**连不上怎么查**：浏览器/curl 打开 `GET /homie/api/pet`，先看 `mode` 和 `gate`：

- `mode:"off"` → 显式关了（`enabled: false`）
- `mode:"auto"`、`gate.service:false`、`gate.loader:false` → 这个 profile 里没有 dsh-pet（或被禁用）——不是故障，装上 dsh-pet 重启即通
- `mode:"auto"`、`gate` 有一项 true、`enabled:true`，但 `probe.reason:"non-json"` → dsh-pet 装了、控制口没通（`/dsh-pet-7340/state` 回的不是它的 JSON：没激活 / 版本太老）；`probe.nextAt` 在未来 = 负缓存中，几秒后再刷
- `menu:null`（自动模式）→ 正常，没配 `menuLabel`；配了却 `menu.registered:false` → 右键项还没注册上（刚启动会退避重试，过几秒再刷；一直 false 说明 `/menu/item` 被拒）
- `chatHook:null`（自动模式）→ 正常，没开 `chat`；开了却 `registered:false` → dsh-pet 版本老、没有 `memory.register`；`chat.calls` 涨但 `chat.hits` 不涨 = 钩子通了、只是你说的话不像教学指令
- `greeted:"failed"` → 问候的探测/广播没成（桌宠窗口没开？），删 `<stateDir>/pet-greeted` 可重来；`"skipped"` = on 模式或 `greet:false`
- `stats.polls` 在涨但 `stats.clicks` 不动、点了菜单没反应 → 点击没送达（长轮询被提前掐断 / 渲染端没上报），看 `stats.lastError`；`stats.lastBroadcast.ok:false` 则看它的 `reason`（`surface` 不对 / 桌宠被占用 / 参数）


### 兼容：`dsh-dafeiyu-pet`（lilulj，独立桌宠）

```yaml
pet:
  enabled: true
  kind: "dafeiyu"
  baseUrl: "http://127.0.0.1:7799"   # 它的本机控制口
  actions: { start: "ext_hello", done: "ext_cheer" }   # clip 名，`GET /health` 可列
```

走 `POST /play`（body `{clip, text?}`），带 `text` 失败自动退回只发 `clip`。

### 硬规则

- 桌宠没装 / 没开 → 全静默返回 false，绝不抛错；失败只 warn 一次
- 单次超时默认 1.2s、不重试、不排队；调用方 `void`，教学不等桌宠
- 例外：菜单长轮询用 15s 超时（服务端 wait 9s），**别让它小于服务端 wait**，否则点击会被僵尸 waiter 吃掉
- `ygc06/fishpet`（Live2D 情绪陪伴）没有「说一句」入口，本桥不做驱动，避免绕过它的陪伴会话
- 桌宠聊天框的教学只走 `petApi7340.memory.register` 的 `recall` 补丁：不改它的配置、不接管 `memory.json`、非教学话术一律返回 `undefined`
- 主会话里的反应与碎碎念提菜都只发文字气泡（不带表情包），且 20s 节流 / 定时投喂，不影响任何工具结果
- 教学节点 → 动作：开课 `start`、推进 `step`、反馈 `note`、收尾 `done`
- 自动模式门没开 = 零请求、零告警、零重试；探测失败进负缓存（1s 起翻倍、封顶 30s），`/state` 必须是带 `pets` 对象的 JSON 才算通（宿主 SPA fallback 的 200 HTML 不算）
- 菜单只在注册成功后才开始长轮询；`menuLabel: ""` = 不注册也不轮询

## 本地跑

```sh
pnpm install                       # 装类型/构建依赖（@deepseek-ai/* 只作 devDep，编译期用）
pnpm check                         # typecheck + 构建 lib/ + 冒烟 + 契约用例
pnpm data:build                    # 建库（自备书源；数据管线，产出语料不动代码）
pnpm data:integrate                # 合并 work/* 产物（写盘前会自动跑 steps-fix：剥标签 + 展开借做法）
node tools/fix-steps.mjs --check   # 现有语料：步骤残留标签 / 借做法是否已清干净
node tools/test-client.mjs         # 客户端卡片（假 React + 假 ModuleLoader）
node tools/panel-smoke.mjs         # 面板宿主半：11 条路由 + 返回形状 + 错误路径
node tools/teach-test.mjs          # 互动教学：教学卡 / 补救 / 课程状态 / 桌宠桥
node tools/pet-chat-test.mjs       # 桌宠聊天框 → 教学：指令识别 / recall 补丁 / 没课不抢
node tools/panel-inject-test.mjs  # 可选服务时序 + 桌宠自动门 / 首次问候（真 cordis）
node tools/panel-dev-server.mjs    # 面板离线 API 服务（curl 用）
node tools/acceptance.mjs          # 端到端断言
node tools/nutrition-check.mjs     # 营养不变量闸门
node tools/pool-report.mjs         # 素菜池构成
node tools/audit.mjs               # 数据审计
```

> 0.7.0 起 TypeScript 编译发布：源码 `src/*.ts` → tsdown 双目标（node ESM `lib/` + 浏览器 classic script `lib/client.js`），装机需 dsh ≥0.2.1。数据管线（`src/build.mjs` 等 4 个）保持 .mjs，由 node ≥22.18 原生 type stripping 直跑 `src/*.ts`。

## 安装（包挂载，带浏览器卡片）

路径挂载只有 Host 半边；要让浏览器也加载客户端卡片，必须装成包。GitHub 直装（包在仓库 `recipe-homie/` 子目录，`#path:` 指过去）：

```sh
dsh plugin --profile desktop add "https://github.com/Nobodyanonymou-s/dsh-recipe-homie#path:recipe-homie"
```

> 0.7.0 起为 TS 包：git 安装会现场跑 `prepare` 构建 `lib/`。pnpm ≥10 第一次 add 会被拦，往该 profile 的 `pnpm-workspace.yaml` 加 `allowBuilds: { "dsh-recipe-homie": true }` 后重跑 add（等于授权装机时执行本包代码，建议钉 commit）。

或本地 tarball（预编译、免 allowBuilds）：`pnpm pack` 后 `dsh plugin add ./dsh-recipe-homie-0.7.0.tgz`。

`cordis.patch.yml` 的 `config.dataDir` 指向你自己的语料目录（**画像 `profile.json` 与状态 `user-state.json` 写在 dataDir 的上一级**，不在 data/ 里面）；改代码要重打包重装重启，重建数据什么都不用做（mtime 自动重载）。`dataDir` 留空时插件不报错：找不到语料就自动回退随包 `data-sample/`（示例语料），搜索结果里会带一句「这是示例语料 + 怎么接全库」的提示；回退模式下画像/状态写在 `~/.dsh/recipe-homie/`，不碰 node_modules。

## 已知边界

- **语料整理残留（0.9.3 已直接改数据）**：61 道步骤尾部粘着 OCR 版面 HTML（`…即可供食。<div align="center">`）、12 道只写「制作方法与《某菜》相同」的借做法。`src/steps-fix.mjs` 一次性剥标签、把整道借做法展开成被引菜的真实步骤、只借一步（出骨）的并入被引菜的出骨步骤并留一行出处附注；已用 `tools/fix-steps.mjs` 写回 `data/recipes.processed.jsonl`（旁边有 `.bak-20261130-before-steps-fix`）。`integrate.mjs` 重建时走同一份逻辑。`与此相同` 这类原文在讲同类菜的句子保持原样。数据修完不用重启宿主（按 mtime 热重载）；`node tools/fix-steps.mjs --check` 可验干净
- **早餐在语料外**：`plan_week` 的早餐建议是固定模板，不是菜谱；库内两餐与天级目标之间的缺口如实报出，由早餐/主食补
- **非笋菇素菜供给受限**（1970s 语料的绿叶菜多半是荤菜配料）：《大众菜谱》摄入后菜单可排非笋菇素菜已到 72 道，每张菜单保证 ≥2 道，但口味多样性仍受语料上限约束
- 国际菜谱（友谊宾馆 1983）是馆子十份基准：检索/学菜线可用，默认不进家常菜单池（份量守卫挡住），单人场景看 perServing（÷10）
- 《中国南北名菜谱》是教材体：步骤少而长是书的风格，不是数据缺失；页码已接入（来自 OCR 分页文件名）。省册少数 OCR 丢页的菜在 `recipe_get` 里诚实标注「（整理版无页码）」
- 同名/近名菜已标出变体关系（254 组），但**没有合并记录**：每册各一版，按 `id` 区分
- 营养是成分表结构化估算（识图校正版可能有识别误差），不是营养标签
- 规划默认是「1970s 餐馆菜」，口味偏重（油/糖/盐都高）；低盐低脂场景靠 presets 过滤，但它筛不掉「做法本身重口」
- `plan_week` / `menu_shuffle` / `cook_rescue` 的 schema 仍是宽松 object（只校验「是对象」），字段收紧在路线图上

## 版权

代码 Apache-2.0。菜谱语料派生自编者藏书（未进入公版，版权在原出版社），不分发、不随包发布；`data-sample` 为品类抽样演示用途。做成公开应用分发文本需要先解决授权。
