/**
 * Catch-all API 404 Handler (`/api/[...path]`)
 *
 * Ensures that unknown `/api/*` routes (such as `/api/v1`, `/api/v3`, `/api/v2/docs`)
 * return a proper JSON 404 response instead of falling through to the SPA `index.html` (F-13).
 */

export default function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
        return res.status(200).end();
    }

    if (req.method === 'HEAD') {
        return res.status(404).end();
    }

    return res.status(404).json({
        error: 'API endpoint not found'
    });
}
