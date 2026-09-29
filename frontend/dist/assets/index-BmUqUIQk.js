(function(){const t=document.createElement("link").relList;if(t&&t.supports&&t.supports("modulepreload"))return;for(const a of document.querySelectorAll('link[rel="modulepreload"]'))l(a);new MutationObserver(a=>{for(const s of a)if(s.type==="childList")for(const i of s.addedNodes)i.tagName==="LINK"&&i.rel==="modulepreload"&&l(i)}).observe(document,{childList:!0,subtree:!0});function o(a){const s={};return a.integrity&&(s.integrity=a.integrity),a.referrerPolicy&&(s.referrerPolicy=a.referrerPolicy),a.crossOrigin==="use-credentials"?s.credentials="include":a.crossOrigin==="anonymous"?s.credentials="omit":s.credentials="same-origin",s}function l(a){if(a.ep)return;a.ep=!0;const s=o(a);fetch(a.href,s)}})();const d=[{title:"Community solar for Ridgeview",category:"Clean energy",creator:"Ridgeview Co-op",raised:18400,goal:25e3,milestones:3,color:"sun",activeMilestone:2},{title:"Open-source mobility toolkit",category:"Public good",creator:"Civic Motion Lab",raised:9200,goal:12e3,milestones:4,color:"mint"},{title:"A neighborhood food archive",category:"Arts & culture",creator:"Common Table",raised:6350,goal:18e3,milestones:3,color:"rose"}],g=document.querySelector("#app");if(!g)throw new Error("Application root was not found");const f=g,m=e=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:0}).format(e);function u(e){const t=Math.min(e.raised/e.goal*100,100),o=e.activeMilestone?`Milestone ${e.activeMilestone} of ${e.milestones}`:"Funding open";return`
    <article class="campaign-row">
      <div class="campaign-mark ${e.color}" aria-hidden="true">${e.title.slice(0,1)}</div>
      <div class="campaign-main">
        <div class="campaign-title-line">
          <h3>${e.title}</h3>
          <span class="category">${e.category}</span>
        </div>
        <p class="creator">by ${e.creator}</p>
        <div class="progress-track" role="progressbar" aria-label="Funding progress for ${e.title}" aria-valuenow="${Math.round(t)}" aria-valuemin="0" aria-valuemax="100">
          <span style="width: ${t}%"></span>
        </div>
        <p class="funding-copy"><strong>${m(e.raised)}</strong> raised of ${m(e.goal)}</p>
      </div>
      <div class="campaign-status">
        <span class="status-dot"></span>${o}
        <span class="milestone-count">${e.milestones} milestones</span>
      </div>
      <button class="icon-button open-campaign" type="button" aria-label="View ${e.title}" title="View campaign">↗</button>
    </article>`}function h(){f.innerHTML=`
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
          <div class="campaign-list" id="campaign-list">${d.map(u).join("")}</div>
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
  `,y()}function y(){var a,s;const e=document.querySelector("#campaign-dialog"),t=document.querySelector("#campaign-form"),o=document.querySelector("#campaign-list"),l=document.querySelector("#campaign-search");(a=document.querySelector("#create-campaign"))==null||a.addEventListener("click",()=>e==null?void 0:e.showModal()),document.querySelectorAll(".close-dialog").forEach(i=>i.addEventListener("click",()=>e==null?void 0:e.close())),(s=document.querySelector("#filter-campaigns"))==null||s.addEventListener("click",()=>c("Campaign filters are planned for the MVP.")),document.querySelectorAll(".open-campaign").forEach(i=>i.addEventListener("click",()=>c("Campaign detail view is planned for the MVP."))),l==null||l.addEventListener("input",()=>{const i=l.value.trim().toLowerCase(),r=d.filter(n=>`${n.title} ${n.category} ${n.creator}`.toLowerCase().includes(i));o&&(o.innerHTML=r.length?r.map(u).join(""):'<p class="empty-state">No campaigns match that search.</p>'),o==null||o.querySelectorAll(".open-campaign").forEach(n=>n.addEventListener("click",()=>c("Campaign detail view is planned for the MVP.")))}),t==null||t.addEventListener("submit",i=>{i.preventDefault();const r=new FormData(t),n=String(r.get("title")).trim(),p=Number(r.get("goal"));if(!n||!Number.isFinite(p)||p<=0)return;const v=String(r.get("category")),b={title:n,category:v,creator:"Guest session",raised:0,goal:p,milestones:3,color:"mint"};d.unshift(b),o&&(o.innerHTML=d.map(u).join("")),e==null||e.close(),t.reset(),c("Preview added for this session. Nothing was published on-chain.")})}function c(e){const t=document.querySelector("#toast");t&&(t.textContent=e,t.classList.add("visible"),window.setTimeout(()=>t.classList.remove("visible"),3200))}h();
