import type { AlignmentStep } from '@speedo/shared'

const ZH_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'] as const
const CJK_NO_SPACE_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/

// High-frequency Traditional -> Simplified Chinese diagnostic map (OpenCC TSCharacters core).
// Space-separated 2-char pairs prevent any off-by-one shift; used ONLY for diagnostic
// reporting (tradSimpDiffCount) — never silently merges Norm MER.
const TRAD_TO_SIMP_PAIRS = [
	'個个 這这 們们 後后 說说 會会 樣样 時时 為为 來来 實实 員员 話话 間间 裡里 裏里 點点 對对 現现 邊边 麼么 當当 轉转',
	'國国 學学 經经 開开 關关 發发 進进 過过 還还 從从 問问 題题 動动 產产 業业 電电 機机 體体 統统 計计 資资 訊讯 網网 絡络',
	'軟软 設设 備备 應应 數数 據据 庫库 雲云 務务 測测 試试 評评 準准 確确 錯错 誤误 語语 陰阴 聲声 頻频 錄录 製制 標标 註注',
	'譯译 識识 聽听 講讲 讀读 寫写 記记 憶忆 練练 習习 驗验 證证 結结 報报 顯显 圖图 錶表 線线 條条 顏颜 區区 頁页 選选 項项',
	'單单 鍵键 擊击 濾滤 較较 優优 復复 嚴严 種种 類类 級级 風风 險险 處处 執执 運运 啟启 異异 連连 斷断 緩缓 儲储 檔档 備备',
	'還还 歸归 升升 級级 環环 參参 變变 權权 帳帐 號号 碼码 認认 授授 隱隐 護护 簽签 銀银 轉转 額额 價价 費费 預预 營营 潤润',
	'損损 長长 漲涨 億亿 萬万 兩两 雙双 幾几 總总 週周 歲岁 歷历 將将 剛刚 雖虽 並并 與与 讓让 給给 達达 獲获 維维 繼继 續续',
	'決决 審审 批批 刪删 擴扩 縮缩 調调 換换 獨独 專专 規规 協协 模模 組组 構构 腳脚 醫医 療疗 診诊 藥药 檢检 術术 緊紧 戶户',
	'團团 隊队 夥伙 供供 場场 銷销 廣广 訂订 倉仓 輸输 飛飞 車车 鐵铁 課课 績绩 論论 藝艺 創创 樂乐 視视 遊游 買买 賣卖 購购',
	'腦脑 螢萤 親亲 愛爱 師师 鄰邻 遠远 東东 內内 誰谁 沒没 該该 須须 願愿 覺觉 懷怀 擔担 仔仔 堅坚 棄弃 難难 氣气 緊紧 睏困',
	'餓饿 飽饱 熱热 乾干 濕湿 髒脏 淨净 舊旧 壞坏 強强 廣广 狹狭 寬宽 輕轻 貴贵 賤贱 窮穷 紅红 藍蓝 綠绿 黃黄 銀银 銅铜 鋼钢',
	'鐘钟 鏡镜 錢钱 鎖锁 鐵铁 門门 閃闪 閉闭 問问 聞闻 閱阅 離离 難难 雲云 響响 頭头 題题 額额 願愿 類类 顧顾 顯显 飛飞',
	'飯饭 飲饮 飾饰 餅饼 館馆 馬马 駕驾 駛驶 驗验 驚惊 體体 髮发 鬧闹 魚鱼 鮮鲜 鳥鸟 雞鸡 鳴鸣 鴨鸭 麵面 黃黄 默默 點点 齊齐',
	'齒齿 龍龙 龜龟 亂乱 亞亚 僅仅 僕仆 儀仪 優优 儲储 兒儿 黨党 蘭兰 興兴 養养 獸兽 冊册 寫写 軍军 農农 沖冲 決决 況况 凍冻',
	'淨净 涼凉 減减 湊凑 凜凛 凝凝 幾几 凱凯 擊击 劃划 劉刘 則则 剛刚 劇剧 劑剂 劍剑 辦办 勸劝 務务 動动 勵励 勞劳 勢势 勤勤',
	'區区 協协 華华 單单 賣卖 衛卫 卻却 廠厂 廳厅 歷历 壓压 厭厌 厲厉 參参 叢丛 吳吴 員员 喚唤 喪丧 喬乔 單单 嘗尝 嚴严 囑嘱',
	'圍围 園圆 國国 圖图 團团 圓圆 聖圣 堅坚 場场 塊块 塑塑 塔塔 塗涂 塞塞 填填 塵尘 境境 墊垫 墓墓 墜坠 增增 墨墨 墮堕 墳坟',
	'壁壁 壇坛 壓压 壘垒 壞坏 壟垄 壯壮 聲声 壺壶 壽寿 夠够 夢梦 夥伙 夾夹 奪夺 奮奋 婦妇 媽妈 嬌娇 嬰婴 孫孙 學学 寧宁 實实',
	'審审 寫写 寬宽 寵宠 寶宝 對对 導导 層层 居居 屆届 屬属 岡岗 島岛 峽峡 崗岗 嵐岚 嶺岭 嶽岳 幣币 師师 帳帐 帶带 常常 幀帧',
	'幫帮 幹干 幾几 庫库 廂厢 廈厦 廚厨 廝厮 廟庙 廠厂 廢废 廣广 廳厅 彈弹 歸归 錄录 彙汇 彥彦 彩彩 影影 徑径 從从 復复 微微',
	'徵征 德德 徹彻 憶忆 忠忠 憂忧 憲宪 憑凭 懇恳 應应 懷怀 懸悬 戀恋 戰战 戲戏 戶户 撲扑 擇择 擊击 擋挡 操操 擔担 據据 擠挤',
	'擬拟 擴扩 擺摆 擾扰 攝摄 攤摊 攪搅 攬揽 敵敌 數数 整整 斷断 舊旧 時时 晉晋 晝昼 暈晕 暫暂 曆历 曉晓 暢畅 書书 會会 朧胧',
	'術术 機机 殺杀 雜杂 權权 條条 來来 楊杨 傑杰 極极 構构 槍枪 標标 樞枢 樣样 樹树 橋桥 檢检 檔档 櫃柜 欄栏 歡欢 歐欧 歲岁',
	'殘残 毀毁 畢毕 氣气 氫氢 氧氧 決决 沒没 溝沟 溫温 準准 滾滚 滿满 漢汉 潔洁 潛潜 潤润 澤泽 濃浓 濟济 濤涛 濫滥 濱滨 灣湾',
	'災灾 煉炼 煙烟 煩烦 煥焕 照照 煮煮 營营 燦灿 燭烛 燒烧 燙烫 熾炽 燈灯 爐炉 爭争 爲为 爵爵 爺爷 爾尔 牆墙 牘牍 牽牵 犧牺',
	'狀状 猶犹 獨独 獄狱 獵猎 獸兽 獻献 環环 現现 瑪玛 瑰瑰 瑣琐 瑤瑶 產产 畝亩 畢毕 畫画 異异 疊叠 療疗 癡痴 癢痒 癱瘫 癲癫',
	'發发 皺皱 盤盘 盧卢 監监 盡尽 眾众 睜睁 睡睡 瞞瞒 瞭了 矚嘱 矯矫 礦矿 碼码 磚砖 礎础 礙碍 確确 禮礼 禱祷 禍祸 禪禅 離离',
	'種种 稱称 穀谷 積积 穎颖 穩稳 穫获 窮穷 窯窑 竅窍 竄窜 競竞 筆笔 築筑 策策 篩筛 籌筹 簽签 簡简 籃篮 籍籍 籠笼 籤签 類类',
	'糧粮 糾纠 紀纪 約约 紅红 納纳 紐纽 純纯 紗纱 紙纸 級级 紛纷 素素 索索 紫紫 紮扎 累累 細细 紳绅 紹绍 終终 組组 結结',
	'絕绝 絡络 給给 統统 絲丝 絳绛 絹绢 綁绑 經经 綜综 綠绿 維维 綱纲 網网 綴缀 緊紧 緒绪 緘缄 線线 締缔 編编 緩缓 緬缅 緯纬',
	'練练 縛缚 縣县 縫缝 縮缩 縱纵 總总 績绩 繁繁 繃绷 織织 繞绕 繪绘 繳缴 繼继 續续 纖纤 纜缆 罰罚 罵骂 罷罢 羅罗 義义 習习',
	'翹翘 翻翻 聯联 聰聪 聲声 職职 聽听 肅肃 脅胁 脈脉 脛胫 脫脱 脹胀 腎肾 腐腐 腕腕 腦脑 腫肿 腳脚 腸肠 腹腹 膩腻 騰腾 膠胶',
	'膩腻 膽胆 臉脸 臘腊 臟脏 臨临 臺台 與与 興兴 舉举 舊旧 艦舰 艙舱 艱艰 豔艳 藝艺 節节 範范 莊庄 莖茎 華华 萊莱 萬万 落落',
	'葉叶 著着 蓋盖 蓮莲 蔭荫 蔣蒋 蔥葱 蔬蔬 藍蓝 藏藏 藥药 蘊蕴 蘇苏 蘋苹 蘭兰 處处 虛虚 號号 虧亏 蟲虫 蝦虾 蝕蚀 螞蚂',
	'螢萤 蠟蜡 衛卫 衝冲 補补 裝装 複复 褲裤 襲袭 覆覆 見见 規规 視视 覽览 覺觉 觀观 觸触 計计 訂订 訊讯 討讨 訓训 託托',
	'記记 訛讹 訝讶 訟讼 訪访 設设 許许 訴诉 診诊 註注 證证 評评 詞词 詢询 試试 詩诗 話话 該该 詳详 誇夸 誌志 認认 誕诞 誘诱',
	'語语 誠诚 誤误 說说 誰谁 課课 調调 談谈 請请 論论 諦谛 諸诸 諾诺 謀谋 謂谓 講讲 謝谢 證证 識识 譜谱 警警 譯译 議议 護护',
	'譽誉 讀读 變变 讓让 讚赞 豈岂 豎竖 豐丰 貝贝 貞贞 負负 財财 貢贡 貧贫 貨货 販贩 貪贪 貫贯 責责 貯贮 貴贵 買买 貸贷 費费',
	'貼贴 貿贸 賀贺 賄贿 資资 賈贾 賊贼 賓宾 賜赐 賞赏 賠赔 賢贤 賣卖 賦赋 質质 賬账 賭赌 賴赖 賺赚 購购 賽赛 贊赞 贈赠 贏赢',
	'趕赶 趙赵 趣趣 趨趋 躍跃 跡迹 踐践 踴踊 踏踏 蹤踪 軀躯 轉转 輪轮 軟软 轟轰 輕轻 輔辅 輛辆 輝辉 輩辈 輸输 轄辖 辦办 辭辞',
	'辯辩 農农 迅迅 迎迎 近近 返返 這这 進进 遠远 違违 連连 遲迟 適适 遭遭 遮遮 遷迁 選选 遺遗 遼辽 邁迈 還还 邊边 邏逻 鄧邓',
	'郵邮 鄰邻 鄭郑 醫医 醬酱 釀酿 釋释 里里 重重 野野 量量 釐厘 金金 針针 釣钓 鈔钞 鈕钮 鈞钧 鈣钙 鈍钝 鈴铃 鐵铁 鉑铂 鉛铅',
	'鉤钩 銀银 銅铜 銘铭 銷销 鋁铝 鋒锋 鋅锌 銳锐 錯错 錫锡 鋼钢 錄录 錐锥 錦锦 錢钱 鍋锅 鍛锻 鍵键 鍾钟 鎖锁 鎮镇 鏡镜 鐘钟',
	'鏈链 鑑鉴 鑽钻 長长 門门 閃闪 閉闭 開开 閏闰 閒闲 間间 閘闸 閣阁 閱阅 闊阔 闖闯 關关 闡阐 隊队 階阶 陽阳 陰阴 陳陈 陸陆',
	'險险 隨随 隱隐 隸隶 隻只 雄雄 雅雅 集集 雙双 雜杂 雞鸡 離离 難难 雲云 零零 雷雷 電电 需需 震震 霧雾 露露 靈灵 靜静 響响',
	'頁页 頂顶 項项 順顺 須须 預预 頑顽 頓顿 頒颁 頌颂 領领 頗颇 頭头 頰颊 頻频 顆颗 題题 額额 顏颜 願愿 類类 顧顾 顯显 風风',
	'飄飘 飛飞 食食 飢饥 飯饭 飲饮 飽饱 飾饰 餅饼 養养 餐餐 餘余 館馆 首首 香香 馬马 馭驭 馳驰 馴驯 駁驳 駐驻 駕驾 駛驶 駝驼',
	'騎骑 騙骗 騷骚 驅驱 驗验 驚惊 驟骤 骨骨 體体 高高 髮发 鬆松 鬧闹 鬱郁 鬼鬼 魂魂 魅魅 魔魔 魚鱼 魯鲁 鮮鲜 鯨鲸 鳥鸟 鳳凤',
	'鳴鸣 鴉鸦 鴨鸭 鴻鸿 鵝鹅 鶴鹤 鷹鹰 鹽盐 鹿鹿 麗丽 麥麦 麵面 麻麻 麼么 黃黄 黎黎 黑黑 默默 點点 黨党 齊齐 齒齿 齡龄 龍龙',
].join(' ')

export const TRAD_TO_SIMP_MAP: ReadonlyMap<string, string> = (() => {
	const map = new Map<string, string>()
	for (const token of TRAD_TO_SIMP_PAIRS.split(/\s+/)) {
		const chars = [...token]
		if (chars.length === 2 && chars[0] !== chars[1]) {
			map.set(chars[0] as string, chars[1] as string)
		}
	}
	return map
})()

export function toSimplifiedDiagnosticChar(ch: string): string {
	return TRAD_TO_SIMP_MAP.get(ch) ?? ch
}

export function foldTradToSimpText(text: string): string {
	let out = ''
	for (const ch of text) {
		out += TRAD_TO_SIMP_MAP.get(ch) ?? ch
	}
	return out
}

/**
 * Counts substitution steps in an alignment that differ solely by Traditional vs Simplified Chinese script.
 */
export function countTradSimpVariantSubs(steps: readonly AlignmentStep[]): number {
	let count = 0
	for (const step of steps) {
		if (step.op !== 'sub' || !step.ref || !step.hyp) continue
		if (step.ref.length === 1 && step.hyp.length === 1 && step.ref !== step.hyp) {
			if (toSimplifiedDiagnosticChar(step.ref) === toSimplifiedDiagnosticChar(step.hyp)) {
				count++
			}
		}
	}
	return count
}

function decideChineseNumberReading(
	prevChar: string,
	nextChar: string,
	defaultLang: string,
): boolean {
	if (CJK_NO_SPACE_RE.test(prevChar) || CJK_NO_SPACE_RE.test(nextChar)) return true
	if (/[a-z]/i.test(prevChar) || /[a-z]/i.test(nextChar)) return false
	return defaultLang.startsWith('zh')
}

export function expandChineseInteger(intStr: string): string {
	const n = Number(intStr)
	if (!Number.isFinite(n) || n < 0 || n >= 100_000_000) {
		return [...intStr].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
	}
	if (n === 0) return '零'
	if (n >= 1900 && n <= 2099 && intStr.length === 4) {
		return [...intStr].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
	}

	if (n >= 10000) {
		const wan = Math.floor(n / 10000)
		const rem = n % 10000
		const wanPart = `${expandChineseUnder10000(wan)}万`
		if (rem === 0) return wanPart
		const bridge = rem < 1000 ? '零' : ''
		return `${wanPart}${bridge}${expandChineseUnder10000(rem, false)}`
	}

	return expandChineseUnder10000(n)
}

function expandChineseUnder10000(n: number, omitLeadingOneTen = true): string {
	const units = ['', '十', '百', '千']
	const digits = [...String(n)].map(Number)
	let out = ''
	let zeroPending = false

	for (let i = 0; i < digits.length; i++) {
		const d = digits[i] ?? 0
		const pos = digits.length - 1 - i
		if (d === 0) {
			zeroPending = true
		} else {
			if (zeroPending && out.length > 0) {
				out += '零'
			}
			if (!(omitLeadingOneTen && d === 1 && pos === 1 && out.length === 0)) {
				out += ZH_DIGITS[d]
			}
			out += units[pos] ?? ''
			zeroPending = false
		}
	}
	return out
}

export function expandChineseNumber(numStr: string): string {
	if (numStr.includes('.')) {
		const [intPart = '0', decPart = ''] = numStr.split('.')
		const intWords = expandChineseInteger(intPart)
		const decWords = [...decPart].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
		return `${intWords}点${decWords}`
	}
	if (numStr.length > 1 && numStr.startsWith('0')) {
		return [...numStr].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
	}
	if (numStr.length >= 6) {
		return [...numStr].map((d) => ZH_DIGITS[Number(d)] ?? d).join('')
	}
	return expandChineseInteger(numStr)
}

/**
 * Expands Arabic numbers and percentages in Chinese/CJK contexts following
 * speechio/chinese_text_normalization conventions while leaving Latin-context
 * numbers untouched for Whisper English normalization.
 */
export function expandChineseNumbersInContext(input: string, defaultLang: string): string {
	// Strip thousands commas before digits when adjacent to CJK or when defaultLang is zh
	const normalizedCommas = input.replace(/\b(\d{1,3}(?:,\d{3})+)\b/g, (m, _g, offset: number) => {
		const prevChar = offset > 0 ? (input[offset - 1] ?? '') : ''
		const nextChar = input[offset + m.length] ?? ''
		if (decideChineseNumberReading(prevChar, nextChar, defaultLang)) {
			return m.replace(/,/g, '')
		}
		return m
	})

	return normalizedCommas.replace(
		/(\d+(?:\.\d+)?)(%?)/g,
		(full, numStr: string, pct: string, offset: number) => {
			const prevChar = offset > 0 ? (normalizedCommas[offset - 1] ?? '') : ''
			const nextIdx = offset + full.length
			const nextChar = nextIdx < normalizedCommas.length ? (normalizedCommas[nextIdx] ?? '') : ''
			if (!decideChineseNumberReading(prevChar, nextChar, defaultLang)) {
				return full
			}
			const body = expandChineseNumber(numStr)
			return pct === '%' ? `百分之${body}` : body
		},
	)
}
