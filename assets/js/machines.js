(() => {
  "use strict";
  const config = window.MACHINES_CONFIG || {};
  const $ = id => document.getElementById(id);
  const number = value => typeof value === "number" && Number.isFinite(value);
  const gib = value => number(value) ? (value / 1024).toFixed(1) : "—";
  const capacity = value => !number(value) ? "—" : value >= 1048576 ? `${(value / 1048576).toFixed(1)} TiB` : `${(value / 1024).toFixed(1)} GiB`;
  const sampleFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", month: "2-digit", day: "2-digit", hour12: false,
    hour: "2-digit", minute: "2-digit", second: "2-digit"
  });
  const cacheKey = "machines.latest.v1", requestTimeout = 8000;
  const staleAfter = config.staleAfterSeconds || 300;
  let inventory = [], snapshots = new Map(), fetchedAt = 0, haveResponse = false, failed = false, busy = false, fromCache = false;
  let running = false, generation = 0, renderedOnline = 0, receivedWallTime = 0;
  const monitorRows = new Map(), activeRequests = new Set();

  // Clean pre-upgrade caches without turning old observations into fresh ones.
  try {
    const raw = localStorage.getItem(cacheKey);
    if (raw && raw.length <= 262144 && raw.includes('"gpu_usage"')) {
      const cleaned = JSON.parse(raw, (key, value) => key === "gpu_usage" ? undefined : value);
      localStorage.setItem(cacheKey, JSON.stringify(cleaned));
    }
  } catch { /* Caching is optional. */ }

  function markReceived() {
    fetchedAt = performance.now();
    receivedWallTime = Date.now();
    haveResponse = true;
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function state(machine) {
    if (machine?.telemetry && ["online", "stale"].includes(machine.status)) {
      // Some mobile browsers pause the monotonic clock during device sleep.
      const elapsed = Math.max(performance.now() - fetchedAt, Date.now() - receivedWallTime);
      return number(machine.age_seconds) && machine.age_seconds >= 0
        && machine.age_seconds + elapsed / 1000 <= staleAfter ? "online" : "stale";
    }
    return machine?.status || "waiting";
  }
  function renderSummary() {
    if (!inventory.length) return;
    const counts = { total: 0, free: 0, used: 0, unknown: 0 };
    inventory.forEach(item => {
      const total = item.gpu_count;
      counts.total += total;
      const machine = snapshots.get(item.id);
      if (state(machine) !== "online") { counts.unknown += total; return; }
      // Missing, duplicated, or unreadable card indices cannot establish availability.
      const cards = new Map();
      (machine.telemetry?.gpus || []).forEach(gpu => {
        if (!Number.isInteger(gpu.index) || gpu.index < 0 || gpu.index >= total) return;
        cards.set(gpu.index, cards.has(gpu.index) ? null : gpu);
      });
      let readable = 0;
      cards.forEach(gpu => {
        if (!gpu || !number(gpu.utilization_pct) || gpu.utilization_pct < 0 || gpu.utilization_pct > 100
            || !number(gpu.memory_used_mib) || gpu.memory_used_mib < 0
            || !number(gpu.memory_total_mib) || gpu.memory_total_mib <= 0 || gpu.memory_used_mib > gpu.memory_total_mib) return;
        readable++;
        if (gpu.utilization_pct < 10 && gpu.memory_used_mib < 1024) counts.free++;
        else counts.used++;
      });
      counts.unknown += total - readable;
    });
    const ready = haveResponse;
    ["total", "free", "used", "unknown"].forEach(key => {
      $(`summary-${key}`).textContent = key === "total" || ready ? String(counts[key]) : "—";
    });
    $("summary-servers").textContent = `${inventory.length} 台服务器`;
    $("summary-unknown").closest(".summary-card").dataset.warning = String(ready && counts.unknown > 0);
  }
  function gpuTable(gpus, current) {
    const table = element("table", "gpu-table");
    table.setAttribute("aria-label", "各张 GPU 的占用和显存");
    const thead = element("thead"), titles = element("tr");
    ["GPU", "占用率", "显存（已用 / 总量）"].forEach(text => {
      const th = element("th", "", text); th.scope = "col"; titles.append(th);
    });
    thead.append(titles);
    const tbody = element("tbody");
    gpus.forEach(gpu => {
      const row = element("tr");
      const label = number(gpu.index) ? `GPU ${gpu.index}` : "编号未知";
      row.append(element("td", "", label));
      const usage = element("td"), load = element("div", "gpu-load");
      const utilization = current === "online" && number(gpu.utilization_pct) ? gpu.utilization_pct : null;
      load.append(element("span", number(utilization) ? "" : "gpu-unavailable", number(utilization) ? `${Math.round(utilization)}%` : "—"));
      if (number(utilization)) {
        const track = element("span", "gpu-track"), fill = element("span");
        track.setAttribute("aria-hidden", "true");
        fill.style.width = `${Math.max(0, Math.min(100, utilization))}%`;
        fill.dataset.high = String(utilization >= 80); track.append(fill); load.append(track);
      }
      usage.append(load); row.append(usage);
      const used = current === "online" ? gpu.memory_used_mib : null;
      const memory = element("td", number(used) ? "" : "gpu-unavailable");
      if (!number(gpu.index) && !number(gpu.memory_total_mib)) {
        memory.append(element("span", "gpu-problem", current === "online" ? "读取异常" : "上次读取异常"));
      } else {
        memory.textContent = `${gib(used)} / ${gib(gpu.memory_total_mib)} GiB`;
      }
      row.append(memory); tbody.append(row);
    });
    table.append(thead, tbody); return table;
  }
  function resourceLine(label, value, ratio) {
    const line = element("div", "machine-resource");
    const values = element("div", "resource-values");
    values.append(element("span", "resource-label", label), element("span", "", value));
    line.append(values);
    if (number(ratio)) {
      const track = element("div", "resource-track"), fill = element("span");
      track.setAttribute("aria-hidden", "true");
      fill.style.width = `${Math.min(100, Math.max(0, ratio))}%`;
      fill.dataset.high = String(ratio >= 90); track.append(fill); line.append(track);
    }
    return line;
  }
  function resources(data, current) {
    const live = current === "online";
    const section = element("div", "machine-resources");
    const cpu = live && number(data?.cpu_percent) ? data.cpu_percent : null;
    section.append(resourceLine("CPU", number(cpu) ? `${cpu.toFixed(1)}%` : "—", cpu));
    const used = live ? data?.memory_used_mib : null, total = data?.memory_total_mib;
    const ratio = number(used) && number(total) && total > 0 ? used / total * 100 : null;
    section.append(resourceLine("内存", `${gib(used)} / ${gib(total)} GiB`, ratio));
    const diskSection = element("div", "machine-disks");
    diskSection.append(element("span", "resource-label", "硬盘 · 可用 / 总量"));
    if (data?.disks?.length) {
      data.disks.forEach(disk => {
        const free = live ? disk.available_mib : null;
        const line = element("div", "machine-disk");
        const low = number(free) && number(disk.total_mib) && disk.total_mib > 0 && free / disk.total_mib < 0.1;
        line.dataset.low = String(low);
        const label = disk.mountpoint === "/" ? "系统盘 /" : disk.mountpoint;
        line.append(element("span", "disk-mount", label), element("span", "disk-capacity", `${capacity(free)} / ${capacity(disk.total_mib)}`));
        if (low) line.append(element("span", "disk-warning", "空间不足 10%"));
        diskSection.append(line);
      });
      if (data.disk_error) diskSection.append(element("span", "resource-unknown", data.disk_error === "query_failed" ? "硬盘信息暂不可读" : "部分硬盘信息暂不可读"));
    } else {
      diskSection.append(element("span", "resource-unknown", "暂未获取"));
    }
    section.append(diskSection); return section;
  }
  function cpuConfiguration(data) {
    const section = element("div", "machine-cpu-config");
    section.append(element("span", "resource-label", "CPU 配置"));
    const model = data?.cpu_model?.replace(/\(R\)|\(TM\)/g, "").replace(/\s+CPU\s+@\s+/, " · ");
    section.append(element("span", "cpu-model", model || "暂未获取"));
    const cores = number(data?.cpu_physical_cores) ? `${data.cpu_physical_cores} 核` : null;
    const threads = number(data?.cpu_logical_cpus) ? `${data.cpu_logical_cpus} 线程` : null;
    const sockets = number(data?.cpu_sockets) && data.cpu_sockets > 1 ? `${data.cpu_sockets} 颗 CPU` : null;
    const counts = [sockets, cores, threads].filter(Boolean);
    if (counts.length) section.append(element("span", "cpu-counts", counts.join(" · ")));
    return section;
  }
  function machineMonitor(item) {
    const machine = snapshots.get(item.id), current = state(machine);
    const monitor = element("div", "machine-monitor"), status = element("div", "machine-monitor-status");
    const badge = element("span", "machine-badge", current === "online" ? fromCache ? "上次数据" : "占用已更新" : "占用未更新");
    badge.dataset.state = fromCache && current === "online" ? "cached" : current; status.append(badge);
    const sampledAt = machine?.telemetry?.observed_at;
    if (sampledAt && Number.isFinite(Date.parse(sampledAt))) {
      status.append(element("span", "machine-last", `最近采样 ${sampleFormat.format(new Date(sampledAt))}`));
    }
    const grid = element("div", "machine-monitor-grid"), hardware = element("section", "machine-system-info");
    hardware.setAttribute("aria-label", `${item.id} CPU、内存和硬盘`);
    hardware.append(cpuConfiguration(machine?.telemetry), resources(machine?.telemetry, current));
    const usage = element("section", "machine-gpu-info");
    usage.append(element("h3", "machine-subheading", "每张 GPU 的使用情况"));
    if (machine?.telemetry?.gpus?.length) {
      usage.append(gpuTable(machine.telemetry.gpus, current));
      const cards = machine.telemetry.gpus;
      const reportedIndices = new Set(cards.filter(gpu => Number.isInteger(gpu.index) && gpu.index >= 0 && gpu.index < item.gpu_count).map(gpu => gpu.index));
      const unidentifiedRows = cards.filter(gpu => !Number.isInteger(gpu.index) || gpu.index < 0 || gpu.index >= item.gpu_count).length;
      const missing = Math.max(0, item.gpu_count - reportedIndices.size - unidentifiedRows);
      if (missing) usage.append(element("p", "machine-empty gpu-problem", `${missing} 张 GPU 未返回指标（编号未知），不计入空余 GPU。`));
    } else {
      usage.append(element("p", "machine-empty", "占用数据暂不可用"));
    }
    grid.append(hardware, usage); monitor.append(status, grid); return monitor;
  }
  function machineCard(item) {
    const card = element("article", "machine-card"), heading = element("header", "machine-card-heading");
    card.dataset.machineId = item.id;
    const identity = element("div", "machine-card-identity");
    const name = item.display_name || item.hostname;
    const title = element("h2", "machine-card-ip", name || item.id);
    title.id = `machine-${item.id.replace(/\./g, "-")}`;
    card.setAttribute("aria-labelledby", title.id);
    identity.append(title);
    if (name) {
      const address = item.ssh_port && item.ssh_port !== 22 ? `${item.id} · SSH ${item.ssh_port}` : item.id;
      identity.append(element("p", "machine-card-address", address));
    }
    heading.append(identity, element("p", "machine-card-hardware", `${item.gpu_model} · ${item.gpu_count} 张 GPU`));
    const monitor = machineMonitor(item); card.append(heading, monitor);
    return {card, monitor};
  }
  function render() {
    if (!running) return;
    renderSummary();
    if (inventory.length) {
      if (!monitorRows.size) $("machines-list").replaceChildren();
      inventory.forEach(item => {
        const existing = monitorRows.get(item.id);
        if (existing) existing.monitor.replaceChildren(...machineMonitor(item).childNodes);
        else { const created = machineCard(item); monitorRows.set(item.id, created); $("machines-list").append(created.card); }
      });
      if (config.requireAuth) document.dispatchEvent(new CustomEvent("machines:monitor-render", {detail: {inventory}}));
    }
    const message = $("machines-message");
    const online = countOnline();
    renderedOnline = online;
    message.dataset.warning = String(Boolean(config.reportingPending || failed || (haveResponse && online < inventory.length)));
    message.textContent = config.reportingPending ? "实时自动更新尚未接通。显卡配置已核实；占用数据未更新时显示“—”，不代表空闲。"
      : failed ? haveResponse && online > 0 ? "暂时无法更新，正显示上次数据；请查看采样时间。每 2 分钟自动重试。"
        : "暂时无法连接数据服务，占用情况暂无法确认。可手动刷新，每 2 分钟也会自动重试。"
      : fromCache ? "已显示上次成功获取的数据，正在后台更新。请查看下方采样时间。"
      : !haveResponse ? "正在连接实时数据（最多等待 8 秒）…"
      : online < inventory.length ? `${online} / ${inventory.length} 台服务器的占用已更新，其余暂不可用。每 2 分钟刷新。`
      : "每 2 分钟更新 GPU、CPU、内存和硬盘使用情况；采样时间见各台服务器。";
    document.dispatchEvent(new CustomEvent("machines:status", {detail: {fresh: online > 0, fromCache}}));
  }
  function countOnline() {
    return inventory.filter(item => state(snapshots.get(item.id)) === "online").length;
  }
  function checkExpiry() {
    // Between two fetches only expiry can change a card. Leave stable DOM
    // alone so a phone does not have to rebuild every row every five seconds.
    if (running && !document.hidden && haveResponse && !window.MACHINES_PAUSED && countOnline() !== renderedOnline) render();
  }
  function validPayload(payload) {
    return payload?.schema_version === 1 && Array.isArray(payload.machines) && payload.machines.length > 0
      && payload.machines.every(machine => machine && typeof machine.id === "string"
        && ["online", "stale", "waiting"].includes(machine.status)
        && (!machine.telemetry || (Array.isArray(machine.telemetry.gpus)
          && machine.telemetry.gpus.every(gpu => gpu && typeof gpu === "object")
          && (machine.telemetry.cpu_model == null || typeof machine.telemetry.cpu_model === "string")
          && (machine.telemetry.disks == null || (Array.isArray(machine.telemetry.disks)
            && machine.telemetry.disks.every(disk => disk && typeof disk.mountpoint === "string"))))));
  }
  function restoreLatest() {
    try {
      const raw = localStorage.getItem(cacheKey);
      if (!raw || raw.length > 262144) return;
      const cached = JSON.parse(raw), elapsed = (Date.now() - cached.savedAt) / 1000;
      if (!number(cached.savedAt) || elapsed < 0 || !validPayload(cached.payload)) return;
      snapshots = new Map(cached.payload.machines.map(machine => [machine.id, {
        ...machine, age_seconds: number(machine.age_seconds) ? machine.age_seconds + elapsed : null
      }]));
      markReceived(); fromCache = true;
    } catch { /* Storage can be disabled by browser privacy settings. */ }
  }
  function restoreEmbedded() {
    try {
      const payload = JSON.parse($("machines-initial-status")?.textContent || "null");
      if (!validPayload(payload)) return false;
      snapshots = new Map(payload.machines.map(machine => [machine.id, machine]));
      markReceived();
      return true;
    } catch { return false; }
  }
  function saveLatest(payload) {
    try { localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), payload })); }
    catch { /* A blocked cache must not prevent live updates. */ }
  }
  async function loadStatus(url, controller) {
    let timeout;
    const read = (async () => {
      const response = await fetch(url, { cache: "no-store", credentials: "same-origin", signal: controller.signal });
      if (response.status === 401 && running && activeRequests.has(controller)) document.dispatchEvent(new CustomEvent("machines:session-expired"));
      if (!response.ok) throw new Error("Status unavailable");
      const payload = await response.json();
      if (!validPayload(payload)) throw new Error("Invalid status");
      return payload;
    })();
    const deadline = new Promise((_, reject) => {
      timeout = setTimeout(() => { reject(new Error("Status timeout")); controller.abort(); }, requestTimeout);
    });
    try {
      // Bound both headers and body reads, even if a browser ignores abort().
      return await Promise.race([read, deadline]);
    } finally { clearTimeout(timeout); controller.abort(); }
  }
  function firstSnapshot(urls, controllers) {
    return new Promise((resolve, reject) => {
      let remaining = urls.length, settled = false;
      const old = [];
      if (!remaining) { reject(new Error("No status routes")); return; }
      urls.forEach((url, index) => {
        loadStatus(url, controllers[index]).then(payload => {
          const fresh = payload.machines.some(machine => machine.status !== "waiting" && machine.telemetry && number(machine.age_seconds)
            && machine.age_seconds >= 0 && machine.age_seconds <= staleAfter);
          if (fresh && !settled) { settled = true; resolve(payload); }
          else old.push(payload);
        }).catch(() => {}).finally(() => {
          remaining--;
          if (remaining || settled) return;
          if (old.length) {
            const age = payload => Math.min(...payload.machines.map(machine => number(machine.age_seconds) ? machine.age_seconds : Infinity));
            old.sort((a, b) => age(a) - age(b)); resolve(old[0]);
          } else reject(new Error("No status route available"));
        });
      });
    });
  }
  async function refresh() {
    if (!running || busy || window.MACHINES_PAUSED) return;
    const requestGeneration = generation;
    busy = true; $("refresh-machines").disabled = true;
    const controllers = [];
    try {
      const urls = [...new Set([config.statusUrl, ...(config.statusUrls || [])].filter(Boolean))];
      controllers.push(...urls.map(() => new AbortController()));
      controllers.forEach(controller => activeRequests.add(controller));
      const payload = await firstSnapshot(urls, controllers);
      if (!running || requestGeneration !== generation || window.MACHINES_PAUSED) return;
      snapshots = new Map(payload.machines.map(machine => [machine.id, machine]));
      markReceived(); failed = false; fromCache = false;
      saveLatest(payload);
    } catch { if (requestGeneration === generation) failed = true; }
    finally {
      controllers.forEach(controller => { controller.abort(); activeRequests.delete(controller); });
      if (requestGeneration === generation) { busy = false; $("refresh-machines").disabled = false; if (!window.MACHINES_PAUSED) render(); }
    }
  }
  $("refresh-machines").addEventListener("click", refresh);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkExpiry(); refresh(); } });
  try {
    const embedded = JSON.parse($("machines-inventory")?.textContent || "null");
    if (Array.isArray(embedded) && embedded.length) inventory = embedded;
  } catch { /* Older pages can still load the external inventory. */ }
  function start() {
    if (running) return;
    running = true; generation++;
    const embedded = restoreEmbedded();
    if (!embedded) restoreLatest();
    render();
    if (!embedded) refresh();
  }
  function stop() {
    running = false; generation++; busy = false;
    activeRequests.forEach(controller => controller.abort()); activeRequests.clear();
    snapshots.clear(); monitorRows.clear(); haveResponse = false; fromCache = false; failed = false;
    try { localStorage.removeItem(cacheKey); } catch { /* Storage may be unavailable. */ }
    if ($("machines-initial-status")) $("machines-initial-status").textContent = "null";
    $("machines-list").replaceChildren();
    ["total", "free", "used", "unknown"].forEach(key => { $(`summary-${key}`).textContent = "—"; });
    $("machines-message").textContent = "登录后查看服务器状态。";
  }
  window.MachinesMonitor = Object.freeze({start, stop, refresh});
  if (!inventory.length && !config.requireAuth) {
    fetch("/assets/machines/inventory.json?v=ip2", { cache: "no-store", credentials: "omit" })
      .then(response => { if (!response.ok) throw new Error("Inventory unavailable"); return response.json(); })
      .then(data => { inventory = data; render(); })
      .catch(() => { $("machines-list").replaceChildren(); $("machines-message").textContent = "服务器列表读取失败，请刷新页面。"; });
  }
  if (!config.requireAuth) start();
  setInterval(() => { if (!document.hidden) refresh(); }, config.refreshMs || 120000);
  setInterval(checkExpiry, 5000);
})();
