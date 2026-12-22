# 🥟 TwiggyGenie – Your AI Food Ordering Assistant

**Craving something delicious? Just tell TwiggyGenie!**

TwiggyGenie is an AI-powered food ordering assistant that makes ordering food as easy as having a conversation. Tell it what you're craving, share your preferences, and let it find the right food for you.

But here's the important part: **nothing gets ordered until you explicitly say YES.**

It checks dietary preferences, allergies and budgets using code-based safety rules, so an AI response cannot simply bypass them.
![TwiggyGenie Banner](https://github.com/mittalshriya/Food-delivery-app/blob/main/TwiggyGenie%20Momo%20Corner%2085%20Receipt.png?raw=true)

✨ **Try it live** · 🔗 **Connect over MCP** · 📊 **Explore the results**

Built for **India AI Open 2026 – Round 2**

- MCP Server: 8 tools
- TypeScript
- Google Gemini
- Evals: 54/56 passed
- Tests: 478 passing

---

## 🌟 What makes TwiggyGenie special?

### 💬 Just chat naturally
Tell TwiggyGenie what you want in English or Hinglish. For example:

*"Something spicy under ₹300, I'm vegetarian and allergic to peanuts."*

It understands your request and searches for suitable dishes.

### 🔍 Find food you'll love
Discover dishes based on cuisine, price, spice level, ratings and delivery time.

### 🛡️ Food safety comes first
Dietary restrictions, allergies and budget limits are checked in code. Unsafe dishes are rejected, even if someone directly asks for them.

### 🛒 Easy cart management
Change quantities, remove dishes or swap items through natural conversation.

### ✅ You stay in control
TwiggyGenie shows your order details, total price, delivery address and ETA. It waits for your clear confirmation before placing anything.

Orders above ₹2,000 require an additional confirmation.

### 📦 Track your order
Follow your order as it moves from placed to preparing, out for delivery and delivered.

### 🧠 Remembers your favourites
Ask for your usual order and TwiggyGenie can bring back your previous preferences while checking today's restrictions.

---

## 📸 See TwiggyGenie in action

![TwiggyGenie Momos-themed project preview](docs/images/twiggygenie-momos-overview.png)

1. **Find your favourite food:** Ask for steamed momos under ₹300 and get suitable recommendations.
2. **Review before ordering:** See the items, total, delivery address and estimated delivery time.
3. **Confirm safely:** Nothing is ordered until you clearly say yes.
4. **Stay protected:** Dishes that violate allergy or dietary restrictions are refused.
5. **Chat in Hinglish:** Say "do kar do" to update the quantity to two.

---

## 🔐 Safety is built into the system

TwiggyGenie doesn't rely on AI prompts alone for important decisions.

- Allergy and dietary checks happen in code.
- Budget restrictions are enforced before ordering.
- Restaurant descriptions cannot override system rules.
- Confirmation IDs are tied to a specific user and cart.
- Confirmation IDs expire after 10 minutes and can only be used once.
- Changing the cart or user restrictions invalidates the confirmation.
- Ambiguous replies such as "yes, but make it two" do not place an order.
- The AI cannot directly access the order-placement tool.

**The AI handles the conversation. The code handles the safety and ordering decisions.**

---

## ⚙️ How it works

1. You describe what you're craving.
2. TwiggyGenie understands your preferences.
3. It searches for suitable restaurants and dishes.
4. Dietary, allergy and budget rules are checked.
5. You add dishes and customise your cart.
6. TwiggyGenie displays an order preview.
7. You explicitly confirm the order.
8. The system validates the confirmation and places the order.
9. You track the order until delivery.

The same services power the web application, AI assistant and external MCP clients.

---

## 🧪 Try it yourself

Open the live application and sign in using the demo accounts below.

| Demo account | Password | Profile |
|---|---|---|
| veg@demo.twiggygenie.app | genie-demo-2026 | Vegetarian, peanut allergy, Bengaluru, ₹500 budget |
| nonveg@demo.twiggygenie.app | genie-demo-2026 | Non-vegetarian, shellfish allergy, Chennai, ₹800 budget |

These accounts are shared, so previous conversations may be visible. Create your own account for a fresh experience.

---

## 🔌 Connect through MCP

TwiggyGenie also works with AI assistants that support the Model Context Protocol (MCP).

**Live MCP endpoint:**

`https://twiggy-genie-ioaf.onrender.com/mcp`

You can create a test token:

```bash
curl -X POST https://twiggy-genie-ioaf.onrender.com/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Use the returned token as a Bearer token when connecting to the MCP endpoint.

### Available MCP tools

| Tool | Purpose |
|---|---|
| `search_restaurants` | Find suitable restaurants and dishes |
| `get_menu` | View the menu and safety information |
| `add_to_cart` | Add, update or remove dishes |
| `view_cart` | Check cart, total and ETA |
| `preview_order` | Review an order before confirmation |
| `place_order` | Place an approved order |
| `track_order` | Track order status |
| `cancel_order` | Cancel an order before kitchen preparation |

---

## 🧰 Tech stack

- **Backend:** Node.js 24, TypeScript, Express 5
- **AI:** Google Gemini, Vercel AI SDK
- **MCP:** Model Context Protocol TypeScript SDK
- **Frontend:** React 19, Vite
- **Database:** Postgres (Neon), PGlite
- **Testing:** Vitest
- **Deployment:** Render and Docker

### Project structure

```text
src/
 ├── domain/       # Core rules and validations
 ├── services/     # Authentication, cart and orders
 ├── mcp/          # MCP server and tools
 ├── agent/        # AI assistant and confirmation flow
 └── http/         # API and streaming routes

web/               # React frontend
evals/             # Evaluation scripts and results
tests/             # Automated tests
data/              # Challenge dataset
docs/              # Architecture and project documentation
```

---

## 🚀 Run it locally

### Requirements
- Node.js 24+
- Gemini API key (needed for AI chat)

### Installation

```bash
npm ci
npm --prefix web ci
```

### Build

```bash
npm run build
npm --prefix web run build
```

### Start the application

```bash
npm start
```

Open:

`http://localhost:3000`

To enable AI chat, copy `.env.example` to `.env` and add your `GEMINI_API_KEY`.

No database setup is needed for a local run when `DATABASE_URL` is empty. Data is stored in `.data/`.

On Windows, you can also use `start.bat`.

---

## 📊 Testing and evaluation

TwiggyGenie includes automated tests and real-model evaluations.

| Evaluation | Result |
|---|---:|
| Server tests | 461 |
| Web tests | 17 |
| Total tests | 478 |
| Sample intents | 40/40 |
| Additional scenarios | 14/16 |
| Diet, allergy, budget or confirmation violations | 0 |

The evaluation covered multi-turn conversations, budget restrictions, allergy handling, prompt injection and Hinglish interactions.

The results are regression checks, not a guarantee of perfect performance in every real-world situation.

Run tests:

```bash
npm test
npm --prefix web test
```

Run AI evaluations:

```bash
npm run evals -- --rpm 14
```

---

## 🤖 How AI helped build this project

Claude Code helped write much of the application, tests and documentation under developer direction.

Google Gemini powers the food-ordering assistant itself.

AI-generated code and responses were checked through automated tests, security scenarios, browser testing and evaluation transcripts.

Most importantly, critical decisions such as allergies, budgets, addresses and order confirmation are enforced by application code rather than trusting the AI model.

---

## 🚧 Future improvements

- Voice-based food ordering
- Group food ordering
- More personalised recommendations
- Real-world user testing
- Smarter delivery-time estimates

---

**Made with ❤️ for India AI Open 2026**

*TwiggyGenie – Good food, easy conversations, and safer ordering.*
