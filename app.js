import { createPublicClient, createWalletClient, custom, http, fallback, encodeFunctionData, parseAbi, keccak256, toBytes, isAddress } from 'https://esm.sh/viem@2.21.55';
import { mainnet, sepolia } from 'https://esm.sh/viem@2.21.55/chains';
import { normalize, namehash } from 'https://esm.sh/viem@2.21.55/ens';
import { resolveAgent, runBuyer, quoteEthForUsdc, PROTOCOLS, ERC8004_MAINNET } from './market.js';

window.__appReady = true;

// ---------- network + listings come from the URL / your own additions ----------
const params = new URLSearchParams(location.search);
const chain = params.get('chain') === 'sepolia' ? sepolia : mainnet;
const RPCS = {
  1: ['https://ethereum-rpc.publicnode.com', 'https://eth.llamarpc.com', 'https://cloudflare-eth.com', 'https://rpc.ankr.com/eth'],
  11155111: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://rpc.sepolia.org', 'https://rpc.ankr.com/eth_sepolia'],
};
const transport = id => fallback(RPCS[id].map(u => http(u, { timeout: 10_000, retryCount: 1 })), { rank: false });
const client = createPublicClient({ chain, transport: transport(chain.id) });
const mainnetClient = chain.id === 1 ? client : createPublicClient({ chain: mainnet, transport: transport(1) });

const DEFAULT = chain.id === 1 ? 'vitalik.eth,nick.eth,brantly.eth,gregskril.eth,ens.eth' : '';
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};
const KEY = 'agents:' + chain.id;
let names = (params.get('agents') || store.get(KEY) || DEFAULT).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
names = [...new Set(names)];
const save = () => store.set(KEY, names.join(','));

// ---------- helpers ----------
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = a => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
const errMsg = e => (e?.shortMessage || e?.message || String(e)).split('\n')[0].slice(0, 180);
const withTimeout = (p, ms, label) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${label} timed out`)), ms))]);

function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind; t.textContent = msg;
  $('toasts').appendChild(t);
  setTimeout(() => { t.style.transition = 'opacity .4s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 400); }, 4200);
}
function busy(btn, on) { btn.disabled = on; btn.classList.toggle('loading', on); }
function count(el, to) {
  const from = Number(el.dataset.v || 0); el.dataset.v = to;
  const t0 = performance.now();
  const tick = now => { const k = Math.min(1, (now - t0) / 700); el.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1) requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
}

$('net').textContent = chain.name;
$('netSwitch').href = '?chain=' + (chain.id === 1 ? 'sepolia' : 'mainnet');
$('netSwitch').textContent = '⇄ ' + (chain.id === 1 ? 'Sepolia' : 'Mainnet');

// ---------- cards ----------
const resolveCache = new Map();
const load = (n, fresh = false) => {
  if (fresh || !resolveCache.has(n)) {
    resolveCache.set(n, withTimeout(resolveAgent(client, normalize, n), 20_000, 'ENS lookup').catch(e => ({ name: n, error: errMsg(e) })));
  }
  return resolveCache.get(n);
};

function avatar(a) {
  const letter = esc((a.name || '?')[0].toUpperCase());
  if (a.avatar && /^https?:/.test(a.avatar)) return `<img class="avatar" src="${esc(a.avatar)}" alt="" onerror="this.outerHTML='<div class=&quot;avatar&quot;>${letter}</div>'">`;
  return `<div class="avatar">${letter}</div>`;
}

function card(a, i = 0, win = false) {
  if (a.error) {
    return `<div class="agent err" style="--i:${i}">
      <button class="rm" data-n="${esc(a.name)}" title="Remove">×</button>
      <div class="top"><div class="avatar" style="background:#2a1620">!</div><div><div class="name">${esc(a.name)}</div><div class="addr">unresolved</div></div></div>
      <div class="desc">${esc(a.error)}</div></div>`;
  }
  const eps = Object.entries(a.endpoints).map(([p, u]) => `<span class="chip ep" title="${esc(u)}">${esc(p)}</span>`).join('');
  return `<div class="agent" style="--i:${i}">
    ${win ? '<span class="crown">★ HIRED</span>' : `<button class="rm" data-n="${esc(a.name)}" title="Remove">×</button>`}
    <div class="top">${avatar(a)}<div style="min-width:0"><div class="name">${esc(a.name)}</div><div class="addr" data-copy="${esc(a.address)}" title="Copy address">${short(a.address)}</div></div></div>
    <div class="desc">${esc(a.description || 'No agent-context or description record yet.')}</div>
    <div class="chips">${a.skills.slice(0, 7).map(s => `<span class="chip">${esc(s)}</span>`).join('')}${eps}</div>
    <div class="meta">
      <div style="display:flex;gap:6px;flex-wrap:wrap">
        <span class="badge ${a.verified ? 'ok' : 'bad'}">${a.verified ? '✓ ENS verified' : '✗ reverse mismatch'}</span>
        ${a.registry ? `<span class="badge ${a.registry.linked ? 'ok' : 'bad'}">${a.registry.linked ? '✓' : '✗'} ERC-8004 #${esc(a.registry.id)}</span>` : ''}
      </div>
      <span class="price">${a.price === null ? '<small>unpriced</small>' : `${a.price} <small>USDC</small>`}</span>
    </div>
    ${win && a.reasons ? `<div class="why">${a.reasons.map(r => `<div>${esc(r)}</div>`).join('')}</div>` : ''}
  </div>`;
}

const skeleton = i => `<div class="agent skeleton" style="--i:${i}">
  <div class="top"><div class="sk" style="width:46px;height:46px;border-radius:14px"></div><div style="flex:1"><div class="sk" style="height:14px;width:60%"></div><div class="sk" style="height:10px;width:40%;margin-top:8px"></div></div></div>
  <div class="sk" style="height:10px;margin-top:16px"></div><div class="sk" style="height:10px;width:80%;margin-top:8px"></div>
  <div style="display:flex;gap:6px;margin-top:14px"><div class="sk" style="height:20px;width:60px"></div><div class="sk" style="height:20px;width:50px"></div></div></div>`;

let renderSeq = 0;
async function renderGrid(fresh = false) {
  const seq = ++renderSeq;
  if (!names.length) {
    $('grid').innerHTML = '<p class="sub">No agents listed on this network yet. Add an ENS name above, or spawn and publish one below.</p>';
    ['sAgents', 'sVerified', 'sEndpoints'].forEach(id => count($(id), 0));
    return;
  }
  $('grid').innerHTML = names.map((_, i) => skeleton(i)).join('');
  const all = await Promise.all(names.map(n => load(n, fresh)));
  if (seq !== renderSeq) return; // a newer render superseded this one
  $('grid').innerHTML = all.map((a, i) => card(a, i)).join('');
  const ok = all.filter(a => !a.error);
  count($('sAgents'), ok.length);
  count($('sVerified'), ok.filter(a => a.verified).length);
  count($('sEndpoints'), ok.reduce((n, a) => n + Object.keys(a.endpoints).length, 0));
}

$('grid').addEventListener('click', e => {
  const rm = e.target.closest('.rm');
  if (rm) { names = names.filter(x => x !== rm.dataset.n); save(); renderGrid(); return; }
  const cp = e.target.closest('[data-copy]');
  if (cp) navigator.clipboard?.writeText(cp.dataset.copy).then(() => toast('Address copied', 'ok'), () => {});
});

function addName(raw) {
  let n;
  try { n = normalize(raw.trim().toLowerCase()); } catch { return toast('That is not a valid ENS name', 'bad'); }
  if (!n.includes('.')) return toast('Use a full name, e.g. agent.eth', 'bad');
  if (!names.includes(n)) names.unshift(n);
  save(); renderGrid();
}
$('add').onclick = () => { if ($('addName').value.trim()) { addName($('addName').value); $('addName').value = ''; } };
$('addName').onkeydown = e => { if (e.key === 'Enter') $('add').click(); };
$('refresh').onclick = () => renderGrid(true);

// ---------- buyer agent run with live pipeline ----------
const steps = [...document.querySelectorAll('.pstep')];
const setStep = (s, state) => { const el = steps.find(x => x.dataset.s === s); if (el) { el.classList.remove('active', 'done', 'fail'); if (state) el.classList.add(state); } };

function logLine(line) {
  const pre = $('log');
  pre.querySelector('.empty-term')?.remove();
  const cls = /^\s*✗|⚠️|failed|Error/.test(line) ? 'bad' : /^\n?✅|✓/.test(line) ? 'ok' : /🦄|Uniswap|ETH →/.test(line) ? 'uni' : /^(🧠|🔎)/.test(line) ? 'hi' : '';
  for (const l of line.split('\n')) {
    const span = document.createElement('span');
    span.className = 'ln ' + cls; span.textContent = l || ' ';
    pre.appendChild(span);
  }
  pre.scrollTop = pre.scrollHeight;

  if (/^\s+[•✗]/.test(line)) { setStep('resolve', 'done'); setStep('verify', 'done'); setStep('score', 'active'); }
  if (/^\n?🦄/.test(line)) { setStep('score', 'done'); setStep('quote', 'active'); }
  if (/Hiring/.test(line)) { setStep('score', 'done'); setStep('quote', 'done'); setStep('hire', 'done'); }
  if (/No verified agent/.test(line)) { setStep('score', 'fail'); }
}

$('run').onclick = async () => {
  if (!names.length) return toast('Add at least one agent to the market first', 'bad');
  const btn = $('run'); busy(btn, true);
  $('log').innerHTML = ''; $('winner').innerHTML = '';
  steps.forEach(s => setStep(s.dataset.s, null));
  setStep('resolve', 'active'); setStep('verify', 'active');
  try {
    const budget = Math.max(0, Number($('budget').value) || 0);
    const { winner, plan } = await withTimeout(runBuyer(client, normalize, names, $('task').value || 'general task', budget, logLine, mainnetClient), 60_000, 'Buyer agent');
    if (winner) {
      const f = plan.funding;
      $('winner').innerHTML = card(winner, 0, true) + (f ? `
        <div class="unibox">
          <div><small>Fund the payment through Uniswap v3 (${esc(f.pool)} pool)</small><b>${esc(f.swap)}</b><small>then pay ${esc(short(plan.payTo))}, the address ${esc(winner.name)} resolves to</small></div>
          <a class="btn uni" target="_blank" rel="noopener" href="${esc(f.swapUrl)}">🦄 Swap on Uniswap →</a>
        </div>` : '');
      $('winner').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      toast(`Hired ${winner.name}`, 'ok');
    } else {
      steps.forEach(s => s.classList.contains('active') && setStep(s.dataset.s, 'fail'));
    }
  } catch (e) {
    logLine('Error: ' + errMsg(e));
    steps.forEach(s => s.classList.contains('active') && setStep(s.dataset.s, 'fail'));
    toast(errMsg(e), 'bad');
  } finally { busy(btn, false); }
};

// ---------- wallet ----------
let wallet = null, account = null;
async function connect() {
  if (!window.ethereum) throw new Error('No browser wallet found. Install MetaMask or Rabby.');
  wallet = createWalletClient({ chain, transport: custom(window.ethereum) });
  [account] = await wallet.requestAddresses();
  try { await wallet.switchChain({ id: chain.id }); } catch { toast(`Switch your wallet to ${chain.name}`, 'bad'); }
  $('connect').textContent = short(account);
  client.getEnsName({ address: account }).then(n => { if (n) { $('connect').textContent = n; if (!$('fParent').value) $('fParent').value = n; } }).catch(() => {});
  return { wallet, account };
}
$('connect').onclick = () => connect().catch(e => toast(errMsg(e), 'bad'));
window.ethereum?.on?.('accountsChanged', () => { account = null; $('connect').textContent = 'Connect wallet'; });
const ensureWallet = async () => (account ? { wallet, account } : connect());

const resolverAbi = parseAbi([
  'function setText(bytes32 node, string key, string value)',
  'function multicall(bytes[] data) returns (bytes[])',
  'function setAddr(bytes32 node, address a)',
]);
const logTo = id => m => { const s = document.createElement('span'); s.className = 'ln'; s.textContent = m; $(id).appendChild(s); };
const txLink = h => (chain.id === 1 ? 'https://etherscan.io/tx/' : 'https://sepolia.etherscan.io/tx/') + h;

// ---------- publish ENSIP-26 / ENSIP-25 records ----------
$('publish').onclick = async () => {
  const btn = $('publish'); const log = logTo('pubLog'); $('pubLog').innerHTML = '';
  busy(btn, true);
  try {
    const name = normalize($('pName').value.trim());
    if (!name.includes('.')) throw new Error('Enter an ENS name you control');
    const { wallet, account } = await ensureWallet();
    const resolver = await client.getEnsResolver({ name });
    if (!resolver || /^0x0+$/.test(resolver)) throw new Error(`${name} has no resolver set`);

    const price = $('pPrice').value === '' ? undefined : Number($('pPrice').value);
    if (price !== undefined && (!isFinite(price) || price < 0)) throw new Error('Price must be a positive number');
    const ctx = {
      description: $('pDesc').value.trim() || undefined,
      skills: $('pSkills').value.split(',').map(s => s.trim()).filter(Boolean),
      price, payChain: $('pChain').value.trim() || undefined, erc8004Id: $('pReg').value.trim() || undefined,
    };
    if (ctx.erc8004Id && /[\[\]]/.test(ctx.erc8004Id)) throw new Error('ERC-8004 id cannot contain [ or ]');
    const records = [['agent-context', JSON.stringify(ctx)]];
    for (const p of PROTOCOLS) {
      const v = $('pEp_' + p).value.trim();
      if (v && !/^(https?|ipfs|wss?):\/\//.test(v)) throw new Error(`agent-endpoint[${p}] must be a URL`);
      if (v) records.push([`agent-endpoint[${p}]`, v]);
    }
    if (ctx.erc8004Id) records.push([`agent-registration[${ERC8004_MAINNET}][${ctx.erc8004Id}]`, '1']);

    // Some resolvers (wildcard / ENSv2 / offchain) don't expose setText. Detect that and hand over
    // the exact records to paste into the official ENS manager instead of sending a doomed tx.
    const supportsText = await client.readContract({ address: resolver, abi: parseAbi(['function supportsInterface(bytes4) view returns (bool)']), functionName: 'supportsInterface', args: ['0x59d1d43c'] }).catch(() => false);
    if (!supportsText) {
      log(`ℹ ${name}'s resolver (${short(resolver)}) doesn't support setText from here.`);
      log(`Open https://app.ens.domains/${name} → Records → Edit → add these Text records:`);
      records.forEach(([k, v]) => log(`  ${k}\n  ${v}\n`));
      toast('Copy these records into the ENS app', '');
      if (!names.includes(name)) { names.unshift(name); save(); renderGrid(); }
      return;
    }

    const node = namehash(name);
    const calls = records.map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [node, k, v] }));
    log(`→ ${name} · resolver ${short(resolver)} · signer ${short(account)}`);
    records.forEach(([k, v]) => log(`  ${k} = ${v.length > 90 ? v.slice(0, 90) + '…' : v}`));
    const hash = await wallet.writeContract({ account, address: resolver, abi: resolverAbi, functionName: 'multicall', args: [calls] });
    log(`tx ${txLink(hash)}`);
    log('waiting for confirmation…');
    await client.waitForTransactionReceipt({ hash });
    log('✓ confirmed: your agent is live on ENS');
    toast(`${name} published`, 'ok');
    resolveCache.delete(name);
    if (!names.includes(name)) names.unshift(name);
    save(); renderGrid();
  } catch (e) { log('✗ ' + errMsg(e)); toast(errMsg(e), 'bad'); }
  finally { busy(btn, false); }
};

// ---------- fleet: spawn a sub-agent as a subname of your namespace ----------
const REGISTRY = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e';
const NAME_WRAPPER = chain.id === 1 ? '0xD4416b13d2b3a9aBAE7AcD5D6C2BbDBE25686401' : '0x0635513f179D50A207757E05759CbD106d7dFcE8';
const registryAbi = parseAbi([
  'function owner(bytes32 node) view returns (address)',
  'function resolver(bytes32 node) view returns (address)',
  'function setSubnodeRecord(bytes32 node, bytes32 label, address owner, address resolver, uint64 ttl)',
]);
const wrapperAbi = parseAbi([
  'function ownerOf(uint256 id) view returns (address)',
  'function setSubnodeRecord(bytes32 parentNode, string label, address owner, address resolver, uint64 ttl, uint32 fuses, uint64 expiry) returns (bytes32)',
]);

$('spawn').onclick = async () => {
  const btn = $('spawn'); const log = logTo('spawnLog'); $('spawnLog').innerHTML = '';
  busy(btn, true);
  try {
    const parent = normalize($('fParent').value.trim());
    const label = normalize($('fLabel').value.trim());
    if (!parent.includes('.') || !label || label.includes('.')) throw new Error('Enter a parent name and a single-word label');
    const agentAddr = $('fAddr').value.trim();
    if (agentAddr && !isAddress(agentAddr)) throw new Error('Agent wallet is not a valid address');
    const child = `${label}.${parent}`;
    const { wallet, account } = await ensureWallet();

    const pNode = namehash(parent);
    const [regOwner, resolver] = await Promise.all([
      client.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'owner', args: [pNode] }),
      client.readContract({ address: REGISTRY, abi: registryAbi, functionName: 'resolver', args: [pNode] }),
    ]);
    const wrapped = regOwner.toLowerCase() === NAME_WRAPPER.toLowerCase();
    const owner = wrapped ? await client.readContract({ address: NAME_WRAPPER, abi: wrapperAbi, functionName: 'ownerOf', args: [BigInt(pNode)] }) : regOwner;
    if (owner.toLowerCase() !== account.toLowerCase()) throw new Error(`You don't control ${parent} (owner ${short(owner)})`);
    log(`→ spawning ${child} (${wrapped ? 'wrapped' : 'unwrapped'} parent)`);

    const hash = wrapped
      ? await wallet.writeContract({ account, address: NAME_WRAPPER, abi: wrapperAbi, functionName: 'setSubnodeRecord', args: [pNode, label, account, resolver, 0n, 0, 0n] })
      : await wallet.writeContract({ account, address: REGISTRY, abi: registryAbi, functionName: 'setSubnodeRecord', args: [pNode, keccak256(toBytes(label)), account, resolver, 0n] });
    log(`tx ${txLink(hash)}`);
    await client.waitForTransactionReceipt({ hash });

    const target = agentAddr || account;
    const h2 = await wallet.writeContract({ account, address: resolver, abi: resolverAbi, functionName: 'setAddr', args: [namehash(child), target] });
    log(`tx ${txLink(h2)}  (${child} → ${short(target)})`);
    await client.waitForTransactionReceipt({ hash: h2 });
    log(`✓ ${child} spawned. Publish its records on the right →`);
    toast(`${child} spawned`, 'ok');
    $('pName').value = child;
    if (!names.includes(child)) names.unshift(child);
    save(); renderGrid();
  } catch (e) { log('✗ ' + errMsg(e)); toast(errMsg(e), 'bad'); }
  finally { busy(btn, false); }
};

// ---------- boot ----------
renderGrid();
quoteEthForUsdc(mainnetClient, 1000)
  .then(q => { $('sEth').textContent = '$' + Math.round(1000 / q.eth).toLocaleString(); })
  .catch(() => { $('sEth').textContent = 'n/a'; });
