import "./style.css";

type Campaign = {
  title: string;
  category: string;
  creator: string;
  raised: number;
  goal: number;
  milestones: number;
  color: string;
  activeMilestone?: number;
};

const campaigns: Campaign[] = [
  {
    title: "Community solar for Ridgeview",
    category: "Clean energy",
    creator: "Ridgeview Co-op",
    raised: 18400,
    goal: 25000,
    milestones: 3,
    color: "sun",
    activeMilestone: 2,
  },
  {
    title: "Open-source mobility toolkit",
    category: "Public good",
    creator: "Civic Motion Lab",
    raised: 9200,
    goal: 12000,
    milestones: 4,
    color: "mint",
  },
  {
    title: "A neighborhood food archive",
    category: "Arts & culture",
    creator: "Common Table",
    raised: 6350,
    goal: 18000,
    milestones: 3,
    color: "rose",
  },
];

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("Application root was not found");
}
const appRoot = app;

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);

function renderCampaign(campaign: Campaign): string {
  const progress = Math.min((campaign.raised / campaign.goal) * 100, 100);
  const status = campaign.activeMilestone
    ? `Milestone ${campaign.activeMilestone} of ${campaign.milestones}`
    : "Funding open";

  return `
    <article class="campaign-row">
      <div class="campaign-mark ${campaign.color}" aria-hidden="true">${campaign.title.slice(0, 1)}</div>
      <div class="campaign-main">
        <div class="campaign-title-line">
          <h3>${campaign.title}</h3>
          <span class="category">${campaign.category}</span>
        </div>
        <p class="creator">by ${campaign.creator}</p>
        <div class="progress-track" role="progressbar" aria-label="Funding progress for ${campaign.title}" aria-valuenow="${Math.round(progress)}" aria-valuemin="0" aria-valuemax="100">
          <span style="width: ${progress}%"></span>
        </div>
        <p class="funding-copy"><strong>${formatCurrency(campaign.raised)}</strong> raised of ${formatCurrency(campaign.goal)}</p>
      </div>
      <div class="campaign-status">
        <span class="status-dot"></span>${status}
        <span class="milestone-count">${campaign.milestones} milestones</span>
      </div>
      <button class="icon-button open-campaign" type="button" aria-label="View ${campaign.title}" title="View campaign">↗</button>
    </article>`;
}

function render(): void {
  appRoot.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <a class="brand" href="#" aria-label="FUNDX home"><span class="brand-symbol">F</span><span>FUNDX</span></a>
        <div class="nav-label">WORKSPACE</div>
        <nav aria-label="Main navigation">
          <a class="nav-item active" href="#overview"><span class="nav-icon">⌂</span>Overview</a>
          <a class="nav-item" href="#campaigns"><span class="nav-icon">▤</span>Explore campaigns</a>
          <a class="nav-item" href="#updates"><span class="nav-icon">◷</span>Milestone updates</a>
        </nav>
        <div class="sidebar-bottom">
          <div class="demo-note"><span class="demo-indicator"></span><div><strong>Prototype mode</strong><small>Sample data only</small></div></div>
          <button class="profile-button" type="button" title="Wallet connection is planned for a later milestone"><span class="avatar">G</span><span><strong>Guest session</strong><small>Wallet not connected</small></span><span class="profile-menu">···</span></button>
        </div>
      </aside>

      <main class="main-content" id="overview">
        <header class="topbar"><div class="breadcrumb">Workspace <span>/</span> Overview</div><div class="topbar-actions"><span class="network-label"><span class="network-dot"></span>Local preview</span><button class="avatar-button" aria-label="Account menu" title="Account">G</button></div></header>

        <section class="welcome-section">
          <div><p class="eyebrow">MONDAY, SEPTEMBER 28, 2026 <span class="live-pill">MILESTONE 2 PREVIEW</span></p><h1>Good projects<br />show their progress.</h1><p class="welcome-copy">Back work you believe in, one verified milestone at a time.</p></div>
          <button class="primary-button" id="create-campaign" type="button"><span aria-hidden="true">＋</span> Start a campaign</button>
        </section>

        <section class="metrics" aria-label="Platform snapshot">
          <div class="metric"><span class="metric-label">IN THE COMMUNITY</span><strong>128</strong><span class="metric-caption">campaigns launched</span></div>
          <div class="metric"><span class="metric-label">BACKED SO FAR</span><strong>$482.6k</strong><span class="metric-caption">across all milestones</span></div>
          <div class="metric"><span class="metric-label">DELIVERED</span><strong>76<span class="metric-unit">%</span></strong><span class="metric-caption">milestones approved</span></div>
        </section>

        <section class="campaign-section" id="campaigns">
          <div class="section-heading"><div><p class="eyebrow">A LITTLE MORE ACCOUNTABILITY</p><h2>Campaigns to follow</h2></div><div class="section-controls"><label class="search-box"><span aria-hidden="true">⌕</span><input id="campaign-search" type="search" placeholder="Find a campaign" aria-label="Find a campaign" /></label><button class="filter-button" type="button" id="filter-campaigns"><span aria-hidden="true">☷</span> All projects</button></div></div>
          <div class="campaign-list" id="campaign-list">${campaigns.map(renderCampaign).join("")}</div>
          <p class="prototype-disclaimer">Illustrative sample campaigns. Funding totals and milestone statuses are not connected to a blockchain.</p>
        </section>

        <footer class="page-footer"><span>FUNDX <span class="footer-divider">/</span> DESIGN & SETUP</span><span>Prototype for local review only</span></footer>
      </main>
    </div>

    <dialog id="campaign-dialog" class="campaign-dialog">
      <form method="dialog" id="campaign-form">
        <div class="dialog-heading"><div><p class="eyebrow">NEW PROPOSAL</p><h2>Start with the basics</h2></div><button class="icon-button close-dialog" type="button" aria-label="Close dialog">×</button></div>
        <label class="field-label" for="campaign-title">Campaign title</label><input class="form-input" id="campaign-title" name="title" maxlength="64" required placeholder="What are you building?" />
        <div class="form-grid"><div><label class="field-label" for="campaign-goal">Funding goal (USD)</label><input class="form-input" id="campaign-goal" name="goal" type="number" min="1" step="1" required placeholder="10000" /></div><div><label class="field-label" for="campaign-category">Category</label><select class="form-input" id="campaign-category" name="category"><option>Public good</option><option>Clean energy</option><option>Arts & culture</option><option>Education</option></select></div></div>
        <p class="dialog-note">This preview adds a sample card in this browser session only. It does not publish or collect funds.</p>
        <div class="dialog-actions"><button class="secondary-button close-dialog" type="button">Cancel</button><button class="primary-button" type="submit">Preview campaign</button></div>
      </form>
    </dialog>
    <div class="toast" id="toast" role="status" aria-live="polite"></div>
  `;

  bindInteractions();
}

function bindInteractions(): void {
  const dialog = document.querySelector<HTMLDialogElement>("#campaign-dialog");
  const form = document.querySelector<HTMLFormElement>("#campaign-form");
  const list = document.querySelector<HTMLDivElement>("#campaign-list");
  const search = document.querySelector<HTMLInputElement>("#campaign-search");

  document.querySelector("#create-campaign")?.addEventListener("click", () => dialog?.showModal());
  document.querySelectorAll<HTMLButtonElement>(".close-dialog").forEach((button) =>
    button.addEventListener("click", () => dialog?.close()),
  );
  document.querySelector("#filter-campaigns")?.addEventListener("click", () =>
    showToast("Campaign filters are planned for the MVP."),
  );
  document.querySelectorAll<HTMLButtonElement>(".open-campaign").forEach((button) =>
    button.addEventListener("click", () => showToast("Campaign detail view is planned for the MVP.")),
  );
  search?.addEventListener("input", () => {
    const query = search.value.trim().toLowerCase();
    const filtered = campaigns.filter((campaign) =>
      `${campaign.title} ${campaign.category} ${campaign.creator}`.toLowerCase().includes(query),
    );
    if (list) list.innerHTML = filtered.length ? filtered.map(renderCampaign).join("") : "<p class=\"empty-state\">No campaigns match that search.</p>";
    list?.querySelectorAll<HTMLButtonElement>(".open-campaign").forEach((button) =>
      button.addEventListener("click", () => showToast("Campaign detail view is planned for the MVP.")),
    );
  });

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    const title = String(formData.get("title")).trim();
    const goal = Number(formData.get("goal"));
    if (!title || !Number.isFinite(goal) || goal <= 0) return;
    const category = String(formData.get("category"));
    const created: Campaign = { title, category, creator: "Guest session", raised: 0, goal, milestones: 3, color: "mint" };
    campaigns.unshift(created);
    if (list) list.innerHTML = campaigns.map(renderCampaign).join("");
    dialog?.close();
    form.reset();
    showToast("Preview added for this session. Nothing was published on-chain.");
  });
}

function showToast(message: string): void {
  const toast = document.querySelector<HTMLDivElement>("#toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("visible");
  window.setTimeout(() => toast.classList.remove("visible"), 3200);
}

render();