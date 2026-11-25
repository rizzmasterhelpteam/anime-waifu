const products = new Map([
  ['crimson', 'DODO_TEST_CRIMSON_PRODUCT_ID'],
  ['demon-queen', 'DODO_TEST_DEMON_QUEEN_PRODUCT_ID'],
  ['voice', 'DODO_TEST_VOICE_PRODUCT_ID'],
]);

module.exports = async function checkout(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST.' });
  const product = req.body?.product;
  const productId = process.env[products.get(product)];
  if (!products.has(product)) return res.status(400).json({ error: 'Unknown product.' });
  // Require an explicit switch after fulfillment has been deployed and tested.
  if (process.env.DODO_TEST_CHECKOUT_ENABLED !== 'true' || !productId || !process.env.DODO_TEST_API_KEY) {
    return res.status(503).json({ error: 'Test checkout is currently unavailable.' });
  }
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith('Bearer ')) return res.status(401).json({ error: 'Sign in first.' });
  try {
    const response = await fetch(process.env.SUPABASE_URL + '/auth/v1/user', {
      headers: { apikey: process.env.SUPABASE_PUBLISHABLE_KEY, authorization },
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return res.status(401).json({ error: 'Sign in again.' });
    const user = await response.json();
    if (!user.id || !user.email || user.is_anonymous) return res.status(401).json({ error: 'Sign in with an email account.' });
    const payment = await fetch('https://test.dodopayments.com/checkouts', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.DODO_TEST_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        product_cart: [{ product_id: productId, quantity: 1 }],
        customer: { email: user.email },
        metadata: { waifu_user_id: user.id, waifu_product: product },
        return_url: 'https://anime-waifu-tawny.vercel.app/account.html',
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!payment.ok) throw new Error('Checkout request failed');
    const { checkout_url: url } = await payment.json();
    if (!url || new URL(url).protocol !== 'https:') throw new Error('Invalid checkout URL');
    return res.status(200).json({ url });
  } catch {
    return res.status(502).json({ error: 'Checkout could not be started. Try again later.' });
  }
};
