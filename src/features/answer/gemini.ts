import { db, doc, getDoc, hedged } from '../../firebase'

// ★ 記述式の採点（Gemini）。既存の answerScript.js の gradeDescriptiveAnswer / callGeminiForDescriptiveGrading と同じ。
//   ★ APIキーは、Firestoreの system_keys/gemini から取得して、ブラウザから直接 Gemini を呼ぶ（現状のまま）。
//     あとで、キーを隠す Worker 経由に切り替えるときは、このファイルの中だけを変える（呼び出し側は変えない）。
//   ・複数のモデルを候補として持ち、あるモデルで失敗したら、次のモデルを順に試す（1日の利用回数などの制限に備えて）。
//   ・結果は、0〜10の整数の点数と、評価の理由。
//   ・★ 追加（ユーザーの指示。既存にはない機能）：どのモデルで試しているかを、呼び出し側に知らせる（onAttempt）。
//     採点中の画面に、「○○で試行中...」と出すため。採点の中身・順序・結果は、既存と同じ。

/** 候補のモデル。廃止・変更されたときは、ここを更新する（既存の値のまま）。 */
export const GEMINI_MODEL_CANDIDATES = ['gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite']

let geminiApiKeyCache: string | null = null

export interface GradingResult {
	score: number
	reason: string
	model: string
}

async function getGeminiApiKey(): Promise<string> {
	if (geminiApiKeyCache) return geminiApiKeyCache
	const keyDoc = await hedged(() => getDoc(doc(db, 'system_keys', 'gemini')))
	const apiKey = keyDoc.exists() ? (keyDoc.data() as { apiKey?: string }).apiKey : null
	if (!apiKey) {
		throw new Error('Gemini APIキーが設定されていません。（system_keys/gemini の apiKey）')
	}
	geminiApiKeyCache = apiKey
	return geminiApiKeyCache
}

/** 問題画像のURLを取得し、Geminiに渡せるBase64データへ変換する。 */
async function fetchImageAsBase64(url: string): Promise<{ mimeType: string; base64: string }> {
	const response = await fetch(url)
	if (!response.ok) {
		throw new Error(`問題画像の取得に失敗しました: ${response.status}`)
	}
	const blob = await response.blob()
	const mimeType = blob.type || 'image/jpeg'
	const base64 = await new Promise<string>((resolve, reject) => {
		const reader = new FileReader()
		reader.onload = () => resolve(String(reader.result).split(',')[1] || '')
		reader.onerror = () => reject(reader.error || new Error('画像の読み込みに失敗しました'))
		reader.readAsDataURL(blob)
	})
	return { mimeType, base64 }
}

type Part = { text: string } | { inlineData: { mimeType: string; data: string } }

export async function gradeDescriptiveAnswer({
	problem,
	modelAnswer,
	gradingCriteria,
	submittedText,
	imageUrl,
	onAttempt,
}: {
	problem: string
	modelAnswer: string
	gradingCriteria: string
	submittedText: string
	imageUrl: string
	/** モデルを試す直前に呼ばれる（attempt は 1 から、total は候補の数）。 */
	onAttempt?: (model: string, attempt: number, total: number) => void
}): Promise<GradingResult> {
	const apiKey = await getGeminiApiKey()

	const promptLines = [
		'あなたは採点者です。以下の問題・模範解答・採点基準をもとに、生徒の解答を10点満点で採点してください。',
		'',
		`【問題文】\n${problem}`,
		'',
		`【模範解答】\n${modelAnswer}`,
	]
	if (gradingCriteria) {
		promptLines.push('', `【採点基準】\n${gradingCriteria}`)
	}
	if (imageUrl) {
		promptLines.push('', '※ 問題にはこのあとに続く画像が添付されています。採点の際は画像の内容も踏まえてください。')
	}
	promptLines.push(
		'',
		`【生徒の解答】\n${submittedText}`,
		'',
		'採点基準（採点基準が無い場合は模範解答との一致度や妥当性）をもとに、0〜10の整数のscoreと、生徒に向けた日本語の簡潔な評価理由reasonを返してください。',
	)
	const prompt = promptLines.join('\n')

	const parts: Part[] = [{ text: prompt }]

	if (imageUrl) {
		try {
			const { mimeType, base64 } = await fetchImageAsBase64(imageUrl)
			parts.push({ inlineData: { mimeType, data: base64 } })
		} catch (error) {
			// 画像が取得できなくても、採点自体は続行する（テキストのみで採点）
			console.error('問題画像の取得に失敗しました:', error)
		}
	}

	// ★ 候補モデルを順に試し、失敗したら次のモデルにフォールバックする
	let lastError: unknown = null
	for (let i = 0; i < GEMINI_MODEL_CANDIDATES.length; i++) {
		const model = GEMINI_MODEL_CANDIDATES[i]
		if (onAttempt) onAttempt(model, i + 1, GEMINI_MODEL_CANDIDATES.length)
		try {
			return await callGeminiForDescriptiveGrading(model, apiKey, parts)
		} catch (error) {
			console.error(`Gemini採点エラー(モデル: ${model}):`, error)
			lastError = error
		}
	}
	throw lastError || new Error('Gemini APIでの採点にすべて失敗しました。')
}

/** 指定したモデルで、Gemini に、1件分の記述式採点を依頼する。 */
async function callGeminiForDescriptiveGrading(model: string, apiKey: string, parts: Part[]): Promise<GradingResult> {
	const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'x-goog-api-key': apiKey,
		},
		body: JSON.stringify({
			contents: [{ role: 'user', parts }],
			generationConfig: {
				responseMimeType: 'application/json',
				responseSchema: {
					type: 'object',
					properties: {
						score: { type: 'integer' },
						reason: { type: 'string' },
					},
					required: ['score', 'reason'],
				},
			},
		}),
	})

	if (!response.ok) {
		const errorBody = await response.text().catch(() => '')
		throw new Error(`Gemini APIエラー(${model}): ${response.status} ${errorBody}`)
	}

	const data = (await response.json()) as {
		candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
	}
	const resultText =
		data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts && data.candidates[0].content.parts[0] && data.candidates[0].content.parts[0].text
	if (!resultText) {
		throw new Error(`Gemini APIから採点結果が得られませんでした。(${model})`)
	}

	const parsed = JSON.parse(resultText) as { score?: unknown; reason?: unknown }
	let score = Number(parsed.score)
	if (!Number.isFinite(score)) score = 0
	score = Math.max(0, Math.min(10, Math.round(score)))

	return { score, reason: String(parsed.reason || ''), model }
}

export interface BatchGradingItem {
	userId: string
	score: number
	reason: string
}

/** ライブの主催者用：複数人の記述解答を、まとめて採点する（既存の liveHostScript.js の gradeDescriptiveBatch と同じ）。 */
export async function gradeDescriptiveBatch({
	problem,
	modelAnswer,
	gradingCriteria,
	imageUrl,
	submissions,
}: {
	problem: string
	modelAnswer: string
	gradingCriteria: string
	imageUrl: string
	submissions: Array<{ userId: string; text: string }>
}): Promise<BatchGradingItem[]> {
	const apiKey = await getGeminiApiKey()

	const promptLines = [
		'あなたは採点者です。以下の問題・模範解答・採点基準をもとに、複数の生徒の解答をそれぞれ10点満点で採点してください。',
		'',
		`【問題文】\n${problem}`,
		'',
		`【模範解答】\n${modelAnswer}`,
	]
	if (gradingCriteria) promptLines.push('', `【採点基準】\n${gradingCriteria}`)
	if (imageUrl) promptLines.push('', '※ 問題にはこのあとに続く画像が添付されています。採点の際は画像の内容も踏まえてください。')

	promptLines.push('', '【生徒ごとの解答】')
	submissions.forEach((s) => {
		promptLines.push(`userId: ${s.userId}\n解答: ${s.text}`)
	})
	promptLines.push('', '各生徒について、userId・0〜10の整数のscore・生徒に向けた日本語の簡潔な評価理由reasonを配列で返してください。全員分を必ず含めてください。')

	const parts: Part[] = [{ text: promptLines.join('\n') }]
	if (imageUrl) {
		try {
			const { mimeType, base64 } = await fetchImageAsBase64(imageUrl)
			parts.push({ inlineData: { mimeType, data: base64 } })
		} catch (error) {
			console.error('問題画像の取得に失敗しました:', error)
		}
	}

	// ★ 候補モデルを順に試し、失敗したら次のモデルにフォールバックする
	let lastError: unknown = null
	for (const model of GEMINI_MODEL_CANDIDATES) {
		try {
			return await callGeminiForBatchGrading(model, apiKey, parts)
		} catch (error) {
			console.error(`Gemini一括採点エラー(モデル: ${model}):`, error)
			lastError = error
		}
	}
	throw lastError || new Error('Gemini APIでの採点にすべて失敗しました。')
}

async function callGeminiForBatchGrading(model: string, apiKey: string, parts: Part[]): Promise<BatchGradingItem[]> {
	const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
		body: JSON.stringify({
			contents: [{ role: 'user', parts }],
			generationConfig: {
				responseMimeType: 'application/json',
				responseSchema: {
					type: 'array',
					items: {
						type: 'object',
						properties: {
							userId: { type: 'string' },
							score: { type: 'integer' },
							reason: { type: 'string' },
						},
						required: ['userId', 'score', 'reason'],
					},
				},
			},
		}),
	})

	if (!response.ok) {
		const errorBody = await response.text().catch(() => '')
		throw new Error(`Gemini APIエラー(${model}): ${response.status} ${errorBody}`)
	}

	const data = (await response.json()) as {
		candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>
	}
	const resultText = data?.candidates?.[0]?.content?.parts?.[0]?.text
	if (!resultText) throw new Error(`Gemini APIから採点結果が得られませんでした。(${model})`)

	const parsed = JSON.parse(resultText)
	if (!Array.isArray(parsed)) throw new Error(`採点結果の形式が不正です。(${model})`)

	return parsed.map((item: { userId?: unknown; score?: unknown; reason?: unknown }) => ({
		userId: String(item.userId),
		score: Math.max(0, Math.min(10, Math.round(Number(item.score) || 0))),
		reason: String(item.reason || ''),
	}))
}
