// netlify/functions/deepseek-search.js
// Secure API proxy: generates Google search queries via DeepSeek API
'use strict';

const DEEPSEEK_API_URL = 'https://api.deepseek.com/v1/chat/completions';
const MAX_QUESTION_LENGTH = 2000;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

/** Build the search-query generation prompt */
function buildSearchPrompt(questionText) {
  return `Based on the following AWS exam question, provide simple Google search queries I can use to learn the key technologies mentioned. Keep each query short (4 to 6 words) and focused on one concept at a time. Do not combine multiple topics into one query. Return ONLY the queries, one per line, with no numbering, bullets, or extra text.

Question:
${questionText}`;
}

/** Parse DeepSeek response into an array of query strings */
function parseQueries(content) {
  return content
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0 && line.length < 100)
    // Strip leading bullets/numbers
    .map(line => line.replace(/^[-*•\d]+[.)]\s*/, '').trim())
    .filter(line => line.length > 0)
    .slice(0, 8); // cap at 8
}

exports.handler = async function (event) {
  // Handle CORS preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: CORS_HEADERS, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  // Validate API key exists
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    return { statusCode: 503, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Service not configured' }) };
  }

  // Parse and validate request body
  let question;
  try {
    const body = JSON.parse(event.body || '{}');
    question = body.question;
  } catch (_) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }

  if (!question || typeof question !== 'string' || !question.trim()) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Missing question field' }) };
  }

  if (question.length > MAX_QUESTION_LENGTH) {
    return { statusCode: 400, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Question too long' }) };
  }

  // Call DeepSeek API
  let deepseekResp;
  try {
    deepseekResp = await fetch(DEEPSEEK_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          { role: 'user', content: buildSearchPrompt(question.trim()) }
        ],
        max_tokens: 256,
        temperature: 0.3,
      }),
    });
  } catch (err) {
    return { statusCode: 502, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Upstream request failed' }) };
  }

  if (!deepseekResp.ok) {
    return { statusCode: 502, headers: CORS_HEADERS, body: JSON.stringify({ error: `Upstream error: ${deepseekResp.status}` }) };
  }

  let deepseekData;
  try {
    deepseekData = await deepseekResp.json();
  } catch (_) {
    return { statusCode: 502, headers: CORS_HEADERS, body: JSON.stringify({ error: 'Invalid upstream response' }) };
  }

  const content = deepseekData?.choices?.[0]?.message?.content || '';
  const queries = parseQueries(content);

  return {
    statusCode: 200,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ queries }),
  };
};
