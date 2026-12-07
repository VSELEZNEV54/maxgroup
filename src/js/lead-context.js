/* First page of this tab's visit. Only attribution parameters travel with a submitted inquiry. */
(() => {
  const key = 'maxgroup.lead.visit';
  const url = new URL(location.href);
  const campaign = ['utm_source','utm_medium','utm_campaign','utm_term','utm_content','yclid','gclid'];
  function fromReferrer() {
    try { return new URL(document.referrer); } catch { return null; }
  }
  const ref = fromReferrer();
  const context = {landing: url.pathname, entered_at: new Date().toISOString(),
    referrer: ref ? ref.origin + ref.pathname : '',
    search_query: url.searchParams.get('q') || url.searchParams.get('query') ||
      (ref && (ref.searchParams.get('text') || ref.searchParams.get('q'))) || ''};
  for (const name of campaign) if (url.searchParams.has(name)) context[name] = url.searchParams.get(name).slice(0,250);
  let first = context;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (saved && typeof saved.landing === 'string' && saved.entered_at) first = saved;
    else sessionStorage.setItem(key, JSON.stringify(first));
  } catch { /* This page still supplies context when storage is unavailable. */ }
  window.maxgroupLeadVisit = first;
  function attach(form) {
    for (const [name,value] of Object.entries(first)) {
      if (!value) continue;
      let input = form.elements.namedItem(name);
      if (!input) { input = document.createElement('input'); input.type='hidden'; input.name=name; form.append(input); }
      input.value = String(value).slice(0,512);
    }
  }
  function setup() { document.querySelectorAll('form[data-server-lead], form[data-lead-form], form.q-form').forEach(attach); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',setup); else setup();
})();
