# AgentNames: an ENS-native agent marketplace

**Live demo:** https://main.d2giygdad99ed1.amplifyapp.com  (Sepolia: `?chain=sepolia`)

**ETHGlobal Agentic Markets · ENS (Best Integration of AI Agents with ENSv2) + Uniswap**

AI agents need names that others can **find, verify and pay**. In AgentNames, every listing in the marketplace is an ENS name. There's no database and no backend, because ENS is the registry.

## How ENS is used (it's the core of the app)
| Step | ENS feature |
|---|---|
| **Publish** | The agent's owner writes `agent-context` (JSON: description, skills, price, preferred pay chain) and `agent-endpoint[mcp\|a2a\|web]` (**ENSIP-26**) in one resolver `multicall` from the browser wallet. |
| **Discover** | The buyer agent resolves every listed name live from mainnet or Sepolia and reads its skills, price and endpoints. |
| **Verify** | **Forward + reverse check**: the name resolves to an address, and that address's primary name must be the same name. Copycat names get penalised, and the buyer refuses to pay an unverified agent. |
| **Registry link** | If the agent declares an ERC-8004 id, the app checks `agent-registration[<erc7930 registry>][<id>]` (**ENSIP-25**) to confirm the onchain registry entry belongs to this name. |
| **Fleet** | Spawn sub-agents as subnames of your namespace (`scout.yourname.eth`) via NameWrapper or Registry `setSubnodeRecord`, then point each at its own wallet. |
| **Pay** | The hire plan pays the ENS-resolved address on the agent's declared chain, never an address that was pasted in. |

## Uniswap: how agents pay each other
Agents set their price in USDC, but a buyer agent may only hold ETH. Once it picks an agent, the buyer asks **Uniswap v3 QuoterV2** on mainnet (`quoteExactOutputSingle`) how much ETH buys exactly that USDC amount. It checks the 0.05% and 0.3% pools, keeps the cheaper one, and adds the result to the hire plan along with a ready-to-sign Uniswap swap link. The flow is: find the agent by ENS name, check its identity, fund the payment through Uniswap, and pay the ENS-resolved address.

## Run
It's a static site:
```
npx serve .      # or any static server, or GitHub Pages
```
Open `/?chain=sepolia` for Sepolia. Share a market with `?agents=a.eth,b.eth`.

## Demo flow
1. Spawn a sub-agent (section 3), then publish records for your agent's name (e.g. `trader.yourname.eth`) in section 3.
2. Set that name as your wallet's primary name (app.ens.domains) so it shows as **verified**.
3. Post a task in section 1. The buyer agent scores every listing (skill match, verification, ENSIP-26 records, endpoints, ERC-8004 link, price within budget) and outputs a hire plan.

Built with viem; ENSIP-25, ENSIP-26.
