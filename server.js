import express from 'express'
import { configDotenv } from 'dotenv'

configDotenv()

let keys = []

console.log(typeof process.env.API_KEYS)

try {
    keys = JSON.parse(process.env.API_KEYS || "[]")
    console.log("Loaded API keys:", keys.length)
} catch (e) {
    console.error("Invalid API_KEYS in .env")
    process.exit(1)
}

const app = express()
const port = process.env.PORT || 3005
const GROQ_MODEL = "openai/gpt-oss-120b"
const REQUEST_TIMEOUT_MS = 20000
const MAX_RETRIES = 3
const MAX_QUESTION_LENGTH = 2000

app.get('/', (req, res) => {
    res.send('works')
})

let round = 0

const badKeys = new Set()

const validatePassword = (pass) => pass === process.env.PASSWORD

async function fetchWithTimeout(url, options, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}

function getNextKey() {
    let attempts = 0
    while (attempts < keys.length) {
        round = (round + 1) % keys.length
        const key = keys[round]
        if (!badKeys.has(key)) return key
        attempts++
    }
    return null
}

const prompt = `You are an R programming assistant. Return ONLY the final R code with no explanation and no comments.

Write the code like a beginner student who just started learning programming.

Rules:
- Use very simple logic
- Use basic for loops only
- Avoid optimizations
- Avoid efficient techniques
- Use extra variables even if not needed
- Do step by step calculation
- Do not use compact or smart code
- Prefer longer, simple code instead of short code
- Use print() instead of cat()
- Do not handle edge cases unless explicitly required

Return only the code.`

app.get('/solve', async (req, res) => {
    try {
        const pass = req.query.password
        const question = req.query.question

        if (!pass || !question) {
            return res.status(400).json({ error: 'Missing pass or question parameter' })
        }

        if (!validatePassword(pass)) {
            return res.status(401).json({ error: 'Unauthorized' })
        }

        if (question.length > MAX_QUESTION_LENGTH) {
            return res.status(400).json({ error: 'Question too long' })
        }

        let lastError = null

        for (let i = 0; i < MAX_RETRIES; i++) {
            const key = getNextKey()
            if (!key) {
                return res.status(500).json({ error: 'No valid API keys available' })
            }

            try {
                const apiRes = await fetchWithTimeout("https://api.groq.com/openai/v1/chat/completions", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                        Authorization: `Bearer ${key}`,
                    },
                    body: JSON.stringify({
                        model: GROQ_MODEL,
                        messages: [{ role: "user", content: `${prompt}\n\nProblem Statement: ${question}` }],
                        temperature: 0,
                    }),
                })

                if (!apiRes.ok) {
                    const errText = await apiRes.text()
                    console.error("API error:", errText)

                    // mark key as bad if auth / quota issue
                    if (apiRes.status === 401 || apiRes.status === 429) {
                        badKeys.add(key)
                    }

                    lastError = errText
                    continue
                }

                const data = await apiRes.json()
                const content = data?.choices?.[0]?.message?.content

                if (!content) {
                    lastError = "Empty response"
                    continue
                }

                return res.json({ result: content })

            } catch (err) {
                console.error("Retry error:", err.message)
                lastError = err.message
            }
        }

        return res.status(500).json({ error: lastError || "All retries failed" })

    } catch (error) {
        console.error("Fatal error:", error)
        return res.status(500).json({ error: "Internal server error" })
    }
})

app.listen(port, () => {
    console.log(`Server is running on port ${port}`)
})