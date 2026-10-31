import { getGhsToNgnRate } from './utils/fxRates.js';
import { setCorsHeaders } from './utils/corsHeaders.js';

export default async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const rateData = await getGhsToNgnRate();
    // Cache at Vercel Edge for 5 minutes, allow stale for up to 10 minutes
    res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=600');
    return res.status(200).json({
      success: true,
      data: rateData
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: 'Failed to retrieve exchange rate'
    });
  }
}
