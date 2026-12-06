import { createPublicClient, createWalletClient, custom, http, fallback, encodeFunctionData, parseAbi, keccak256, toBytes } from 'https://esm.sh/viem@2.21.55';
import { mainnet, sepolia } from 'https://esm.sh/viem@2.21.55/chains';
import { normalize, namehash } from 'https://esm.sh/viem@2.21.55/ens';
import { resolveAgent, runBuyer, PROTOCOLS, ERC8004_MAINNET } from './market.js';

// ---- network + listings come from the URL, nothing is baked in ----
const params = new URLSearchParams(location.search);
const chain = params.get('chain') === 'sepolia' ? sepolia : mainnet;
const rpcs = chain.id === 1
  ? ['https://ethereum-rpc.publicnode.com', 'https://eth.llamarpc.com', 'https://cloudflare-eth.com']
  : ['https://ethereum-sepolia-rpc.publicnode.com', 'https://rpc.sepolia.org'];
const client = createPublicClient({ chain, transport: fallback(rpcs.map(u => http(u))) });
const mainnetClient = chain.id === 1 ? client : createPublicClient({ chain: mainnet, transport: fallback(['https://ethereum-rpc.publicnode.com', 'https://eth.llamarpc.com'].map(u => http(u))) });

const DEFAULT = chain.id === 1 ? 'vitalik.eth,nick.eth,brantly.eth,gregskril.eth,ens.eth' : '';
const stored = (() => { try { return localStorage.getItem('agents:' + chain.id); } catch { return null; } })();
let names = (params.get('agents') || stored || DEFAULT).split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const save = () => { try { localStorage.setItem('agents:' + chain.id, names.join(',')); } catch {} };

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = a => a ? a.slice(0, 6) + '…' + a.slice(-4) : '';
$('net').textContent = chain.name;
$('netSwitch').href = '?chain=' + (chain.id === 1 ? 'sepolia' : 'mainnet');
$('netSwitch').textContent = 'switch to ' + (chain.id === 1 ? 'Sepolia' : 'Mainnet');

function card(a, win = false) {
  if (a.error) return `<div class="agent"><div class="name">${esc(a.name)}</div><div class="desc">⚠️ ${esc(a.error)}</div><button class="rm" data-n="${esc(a.name)}">remove</button></div>`;
  const img = a.avatar && /^https?:/.test(a.avatar) ? `<img src="${esc(a.avatar)}" alt="">` : `<div class="ph"></div>`;
  const eps = Object.entries(a.endpoints).map(([p, u]) => `<span class="chip">${esc(p)}: ${esc(u)}</span>`).join('');
  return `<div class="agent ${win ? 'win' : ''}">
    <div class="top">${img}<div><div class="name">${esc(a.name)}</div><div class="addr">${short(a.address)}</div></div></div>
    <div class="desc">${esc(a.description || 'No agent-context / description record')}</div>
    <div class="chips">${a.skills.map(s => `<span class="chip">${esc(s)}</span>`).join('')}</div>
    ${eps ? `<div class="chips" style="margin-top:4px">${eps}</div>` : ''}
    <p style="margin:8px 0 0">
      <span class="badge ${a.verified ? 'ok' : 'bad'}">${a.verified ? '✓ ENS verified' : '✗ reverse mismatch'}</span>
      ${a.registry ? `· <span class="badge ${a.registry.linked ? 'ok' : 'bad'}">${a.registry.linked ? '✓' : '✗'} ERC-8004 #${esc(a.registry.id)}</span>` : ''}
      · <span class="muted">${a.price === null ? 'unpriced' : a.price + ' USDC'}</span>
    </p>
    ${win && a.reasons ? `<div class="desc">Why: ${esc(a.reasons.join('; '))}</div>` : `<button class="rm" data-n="${esc(a.name)}">remove</button>`}
  </div>`;
}

async function renderGrid() {
  if (!names.length) { $('grid').innerHTML = '<p class="muted">No listings yet. Add an ENS name above or publish your agent below.</p>'; return; }
  $('grid').innerHTML = names.map(n => `<div class="agent"><div class="name">${esc(n)}</div><div class="desc muted">resolving onchain…</div></div>`).join('');
  const all = await Promise.all(names.map(n => resolveAgent(client, normalize, n).catch(e => ({ name: n, error: e.shortMessage || e.message }))));
  $('grid').innerHTML = all.map(a => card(a)).join('');
}
$('grid').onclick = e => {
  const n = e.target.dataset?.n; if (!n) return;
  names = names.filter(x => x !== n); save(); renderGrid();
};

$('add').onclick = () => {
  const n = $('addName').value.trim().toLowerCase();
  if (!n) return;
  if (!names.includes(n)) names.unshift(n);
  $('addName').value = ''; save(); renderGrid();
};
$('addName').onkeydown = e => { if (e.key === 'Enter') $('add').click(); };

$('run').onclick = async () => {
  $('run').disabled = true; $('log').textContent = ''; $('winner').innerHTML = '';
  const log = line => { $('log').textContent += line + '\n'; };
  try {
    const { winner, plan } = await runBuyer(client, normalize, names, $('task').value, Number($('budget').value) || 0, log, mainnetClient);
    const swap = plan?.funding?.swapUrl;
    if (winner) $('winner').innerHTML = card(winner, true) + (swap ? `<p><a target="_blank" rel="noopener" href="${esc(swap)}">🦄 Fund this payment on Uniswap: ${esc(plan.funding.swap)} →</a></p>` : '');
  } catch (e) { log('Error: ' + e.message); }
  finally { $('run').disabled = false; }
};

// ---- Publish: write ENSIP-26 / ENSIP-25 records to your name with your wallet ----
const resolverAbi = parseAbi([
  'function setText(bytes32 node, string key, string value)',
  'function multicall(bytes[] data) returns (bytes[])',
]);
const pubLog = m => { $('pubLog').textContent += m + '\n'; };

$('publish').onclick = async () => {
  $('pubLog').textContent = '';
  try {
    if (!window.ethereum) throw new Error('No browser wallet found (install MetaMask / Rabby).');
    const name = normalize($('pName').value.trim());
    const wallet = createWalletClient({ chain, transport: custom(window.ethereum) });
    const [account] = await wallet.requestAddresses();
    await wallet.switchChain({ id: chain.id }).catch(() => {});
    const resolver = await client.getEnsResolver({ name });
    pubLog(`Name ${name} · resolver ${resolver} · signer ${account}`);

    const ctx = {
      description: $('pDesc').value.trim(),
      skills: $('pSkills').value.split(',').map(s => s.trim()).filter(Boolean),
      price: $('pPrice').value === '' ? undefined : Number($('pPrice').value),
      payChain: $('pChain').value.trim() || undefined,
      erc8004Id: $('pReg').value.trim() || undefined,
    };
    const records = [['agent-context', JSON.stringify(ctx)]];
    for (const p of PROTOCOLS) { const v = $('pEp_' + p).value.trim(); if (v) records.push([`agent-endpoint[${p}]`, v]); }
    if (ctx.erc8004Id) records.push([`agent-registration[${ERC8004_MAINNET}][${ctx.erc8004Id}]`, '1']);

    const node = namehash(name);
    const calls = records.map(([k, v]) => encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [node, k, v] }));
    records.forEach(([k, v]) => pubLog(`  ${k} = ${v}`));
    const hash = await wallet.writeContract({ account, address: resolver, abi: resolverAbi, functionName: 'multicall', args: [calls] });
    pubLog(`Tx sent: ${hash}\nWaiting for confirmation…`);
    await client.waitForTransactionReceipt({ hash });
    pubLog('✅ Confirmed. Your agent is now listed on ENS.');
    if (!names.includes(name)) names.unshift(name);
    save(); renderGrid();
  } catch (e) { pubLog('Error: ' + (e.shortMessage || e.message)); }
};

// ---- Fleet: spawn a sub-agent as a subname of your namespace (e.g. scout.yourname.eth) ----
const REGISTRY = '0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e';
const NAME_WRAPPER = chain.id === 1 ? '0xD4416b13d2b3a9aBAE7AcD5D6C2BbDBE25686401' : '0x0635513f179D50A207757E05759CbD106d7dFcE8';
const fleetAbi = parseAbi([
  'function owner(bytes32 node) view returns (address)',
  'function resolver(bytes32 node) view returns (address)',
  'function setSubnodeRecord(bytes32 node, bytes32 label, address owner, address resolver, uint64 ttl)',
]);
const wrapperAbi = parseAbi([
  'function setSubnodeRecord(bytes32 parentNode, string label, address owner, address resolver, uint64 ttl, uint32 fuses, uint64 expiry) returns (bytes32)',
]);
const addrAbi = parseAbi(['function setAddr(bytes32 node, address a)']);

$('spawn').onclick = async () => {
  $('pubLog').textContent = '';
  try {
    if (!window.ethereum) throw new Error('No browser wallet found (install MetaMask / Rabby).');
    const parent = normalize($('fParent').value.trim());
    const label = normalize($('fLabel').value.trim());
    if (!parent || !label || label.includes('.')) throw new Error('Enter a parent name and a single-word label.');
    const child = `${label}.${parent}`;
    const wallet = createWalletClient({ chain, transport: custom(window.ethereum) });
    const [account] = await wallet.requestAddresses();
    await wallet.switchChain({ id: chain.id }).catch(() => {});

    const pNode = namehash(parent);
    const [regOwner, resolver] = await Promise.all([
      client.readContract({ address: REGISTRY, abi: fleetAbi, functionName: 'owner', args: [pNode] }),
      client.readContract({ address: REGISTRY, abi: fleetAbi, functionName: 'resolver', args: [pNode] }),
    ]);
    const wrapped = regOwner.toLowerCase() === NAME_WRAPPER.toLowerCase();
    pubLog(`Spawning ${child} (${wrapped ? 'wrapped' : 'unwrapped'} parent) · resolver ${resolver}`);

    const hash = wrapped
      ? await wallet.writeContract({ account, address: NAME_WRAPPER, abi: wrapperAbi, functionName: 'setSubnodeRecord', args: [pNode, label, account, resolver, 0n, 0, 0n] })
      : await wallet.writeContract({ account, address: REGISTRY, abi: fleetAbi, functionName: 'setSubnodeRecord', args: [pNode, keccak256(toBytes(label)), account, resolver, 0n] });
    pubLog(`Subname tx: ${hash}`);
    await client.waitForTransactionReceipt({ hash });

    const agentAddr = $('fAddr').value.trim() || account;
    const h2 = await wallet.writeContract({ account, address: resolver, abi: addrAbi, functionName: 'setAddr', args: [namehash(child), agentAddr] });
    pubLog(`addr tx: ${h2} (points ${child} → ${agentAddr})`);
    await client.waitForTransactionReceipt({ hash: h2 });
    pubLog(`✅ ${child} spawned. Now fill in the publish form below to give it agent records.`);
    $('pName').value = child;
    if (!names.includes(child)) names.unshift(child);
    save(); renderGrid();
  } catch (e) { pubLog('Error: ' + (e.shortMessage || e.message)); }
};

renderGrid();
