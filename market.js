// Shared market logic. `client` is a viem public client (mainnet or sepolia); `normalize` comes from viem/ens.
// Uses the standard ENS agent records:
//   ENSIP-26  agent-context, agent-endpoint[mcp|a2a|web]
//   ENSIP-25  agent-registration[<erc7930 registry>][<agentId>]  (ERC-8004 link)

export const PROTOCOLS = ['mcp', 'a2a', 'web'];
// ERC-8004 Identity Registry on Ethereum mainnet, ERC-7930 encoded (from the ENSIP-25 spec example)
export const ERC8004_MAINNET = '0x000100000101148004a169fb4a3325136eb29fa0ceb6d2e539a432';

const STOP = new Set('the a an and or of on to for in my me with by is it at from best report this that agent'.split(' '));
export const tokenize = (s = '') => s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2 && !STOP.has(w));

/** agent-context may be JSON ({skills, price, description, erc8004Id}) or free text/markdown. */
export function parseContext(raw) {
  if (!raw) return {};
  try { const j = JSON.parse(raw); if (j && typeof j === 'object') return j; } catch {}
  return { description: raw };
}

/** Resolve an ENS name into an agent listing, including identity checks. */
export async function resolveAgent(client, normalize, rawName) {
  const name = normalize(rawName.trim());
  const address = await client.getEnsAddress({ name });
  if (!address) throw new Error(`${name} does not resolve to an address`);

  const text = key => client.getEnsText({ name, key }).catch(() => null);
  const [ctxRaw, desc, avatar, ...eps] = await Promise.all([
    text('agent-context'), text('description'), text('avatar'),
    ...PROTOCOLS.map(p => text(`agent-endpoint[${p}]`)),
  ]);
  const ctx = parseContext(ctxRaw);
  const endpoints = Object.fromEntries(PROTOCOLS.map((p, i) => [p, eps[i]]).filter(([, v]) => v));

  // Identity check 1: forward + reverse. The address's primary name must point back to this name,
  // so a copycat name pointing at someone else's wallet can't impersonate an agent.
  let primary = null;
  try { primary = await client.getEnsName({ address }); } catch {}
  const verified = primary?.toLowerCase() === name.toLowerCase();

  // Identity check 2: ENSIP-25 link to the ERC-8004 onchain agent registry.
  let registry = null;
  if (ctx.erc8004Id !== undefined && ctx.erc8004Id !== '') {
    const key = `agent-registration[${ERC8004_MAINNET}][${ctx.erc8004Id}]`;
    registry = { id: String(ctx.erc8004Id), linked: !!(await text(key)) };
  }

  // Fallback for names whose manager only exposes standard profile fields:
  // read "skills: a, b" and "price: 2 USDC" from the description, and use `url` as the web endpoint.
  if (!ctxRaw && desc) {
    const sk = desc.match(/skills?\s*[:=]\s*([^|·\n;]+)/i);
    const pr = desc.match(/price\s*[:=]\s*\$?\s*([\d.]+)/i);
    if (sk) ctx.skills = sk[1];
    if (pr) ctx.price = pr[1];
  }
  if (!endpoints.web) { const u = await text('url'); if (u) endpoints.web = u; }

  const description = ctx.description || desc || '';
  const declared = Array.isArray(ctx.skills) ? ctx.skills : typeof ctx.skills === 'string' ? ctx.skills.split(',') : [];
  const skills = declared.length ? declared.map(s => s.trim().toLowerCase()).filter(Boolean) : [...new Set(tokenize(description))].slice(0, 8);
  const price = ctx.price !== undefined && !isNaN(Number(ctx.price)) ? Number(ctx.price) : null;

  return { name, address, primary, verified, registry, skills, price, endpoints, description, avatar,
    native: !!ctxRaw, chainPref: ctx.payChain || 'ethereum' };
}

/** Score an agent for a task. score -1 means the agent is excluded. */
export function scoreAgent(a, task, budget) {
  const reasons = [];
  if (a.price !== null && a.price > budget) return { score: -1, reasons: [`price ${a.price} > budget ${budget}`] };
  const hay = (a.skills.join(' ') + ' ' + a.description).toLowerCase();
  const hits = tokenize(task).filter(w => hay.includes(w));
  let score = hits.length * 10;
  if (hits.length) reasons.push(`skill match: ${hits.join(', ')}`);
  if (a.verified) { score += 15; reasons.push('ENS forward+reverse verified'); } else { score -= 20; reasons.push('reverse mismatch'); }
  if (a.native) { score += 10; reasons.push('publishes agent-context (ENSIP-26)'); }
  const eps = Object.keys(a.endpoints);
  if (eps.length) { score += 5 * eps.length; reasons.push(`reachable via ${eps.join('/')}`); }
  if (a.registry?.linked) { score += 15; reasons.push(`ERC-8004 #${a.registry.id} linked (ENSIP-25)`); }
  if (a.price !== null) { score += Math.max(0, 5 - a.price); reasons.push(`price ${a.price} USDC`); }
  return { score, reasons };
}

// ---- Uniswap: the buyer funds the payment by swapping ETH -> USDC at the live pool price ----
const QUOTER_V2 = '0x61fFE014bA17989E743c5F6cB21bF9697530B21e'; // Uniswap v3 QuoterV2, Ethereum mainnet
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const quoterAbi = [{
  name: 'quoteExactOutputSingle', type: 'function', stateMutability: 'nonpayable',
  inputs: [{ name: 'params', type: 'tuple', components: [
    { name: 'tokenIn', type: 'address' }, { name: 'tokenOut', type: 'address' }, { name: 'amount', type: 'uint256' },
    { name: 'fee', type: 'uint24' }, { name: 'sqrtPriceLimitX96', type: 'uint160' }] }],
  outputs: [{ name: 'amountIn', type: 'uint256' }, { name: 'sqrtPriceX96After', type: 'uint160' },
    { name: 'initializedTicksCrossed', type: 'uint32' }, { name: 'gasEstimate', type: 'uint256' }],
}];

/** Ask Uniswap how much ETH buys exactly `usdc` USDC. Tries the 0.05% and 0.3% pools and keeps the cheaper one. */
export async function quoteEthForUsdc(mainnetClient, usdc) {
  const amount = BigInt(Math.round(usdc * 1e6));
  const tries = await Promise.all([500, 3000].map(fee =>
    mainnetClient.simulateContract({ address: QUOTER_V2, abi: quoterAbi, functionName: 'quoteExactOutputSingle',
      args: [{ tokenIn: WETH, tokenOut: USDC, amount, fee, sqrtPriceLimitX96: 0n }] })
      .then(r => ({ fee, wei: r.result[0], gas: r.result[3] }), () => null)));
  const best = tries.filter(Boolean).sort((a, b) => (a.wei < b.wei ? -1 : 1))[0];
  if (!best) throw new Error('Uniswap quote unavailable');
  const eth = Number(best.wei) / 1e18;
  return {
    eth, feeTier: best.fee / 10000 + '%', gasEstimate: best.gas.toString(),
    swapUrl: `https://app.uniswap.org/swap?chain=mainnet&inputCurrency=ETH&outputCurrency=${USDC}&value=${usdc}&field=output`,
  };
}

/** Buyer agent: resolve every listing, score, pick the best verified agent, and output a hire plan. */
export async function runBuyer(client, normalize, names, task, budget, log = console.log, mainnetClient = client) {
  log(`🧠 Task: "${task}"  ·  budget ${budget} USDC`);
  log(`🔎 Resolving ${names.length} ENS listings onchain…`);
  const results = await Promise.all(names.map(n => resolveAgent(client, normalize, n).catch(e => ({ name: n, error: e.shortMessage || e.message }))));
  const ranked = [];
  for (const a of results) {
    if (a.error) { log(`  ✗ ${a.name}: ${a.error}`); continue; }
    const { score, reasons } = scoreAgent(a, task, budget);
    log(`  ${score < 0 ? '✗' : '•'} ${a.name} — score ${score}  [${reasons.join('; ')}]`);
    if (score >= 0) ranked.push({ ...a, score, reasons });
  }
  ranked.sort((x, y) => y.score - x.score);
  const winner = ranked.find(a => a.verified);
  if (!winner) { log('⚠️  No verified agent fits this task/budget. Refusing to pay an unverified address.'); return { winner: null, ranked }; }
  const plan = {
    hire: winner.name, payTo: winner.address, amountUSDC: winner.price ?? 0, payChain: winner.chainPref,
    contact: winner.endpoints.mcp || winner.endpoints.a2a || winner.endpoints.web || '(no endpoint published)',
    proof: `${winner.name} → ${winner.address} → ${winner.primary}`,
  };
  if (plan.amountUSDC > 0) {
    log(`\n🦄 Asking Uniswap how much ETH buys ${plan.amountUSDC} USDC…`);
    try {
      const q = await quoteEthForUsdc(mainnetClient, plan.amountUSDC);
      plan.funding = { via: 'Uniswap v3', swap: `${q.eth.toFixed(6)} ETH → ${plan.amountUSDC} USDC`, pool: q.feeTier, gasEstimate: q.gasEstimate, swapUrl: q.swapUrl };
      log(`   ${plan.funding.swap} (pool ${q.feeTier})`);
    } catch (e) { log('   Uniswap quote failed: ' + (e.shortMessage || e.message)); }
  }
  log(`\n✅ Hiring ${winner.name}\n` + JSON.stringify(plan, null, 2));
  return { winner, ranked, plan };
}
