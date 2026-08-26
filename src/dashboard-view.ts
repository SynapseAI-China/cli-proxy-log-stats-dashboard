import {
  formatBytes,
  providerBreakdown,
} from "./domain";
import type {
  DashboardViewModel,
  HourlySlot,
  PersonUsageRow,
} from "./domain";
import type {
  DailyUsageCell,
  DailyUsageResponse,
  HourlyUsageEntry,
  HourlyUsageResponse,
  ProviderFilter,
} from "./types";

export type PersonDetailTab = "day" | "hour";

export type HourlyPanelViewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error" }
  | {
    status: "ready";
    response: HourlyUsageResponse;
    slots: HourlySlot[];
  };

export interface DashboardInteractionState {
  expandedDay: string | null;
  expandedPerson: string | null;
  personTab: PersonDetailTab;
  hourlyDate: string | null;
  hourlyPanel: HourlyPanelViewState;
}

type UsageDetail = DailyUsageCell | HourlyUsageEntry;

const countFormatter = new Intl.NumberFormat("zh-CN");

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character]!);
}

function formatCount(value: number): string {
  return countFormatter.format(value);
}

export function personToken(value: string): string {
  let token = "";
  for (let index = 0; index < value.length; index += 1) {
    token += value.charCodeAt(index).toString(16).padStart(4, "0");
  }
  return token;
}

function renderUsageBar(basisPoints: number): string {
  const width = (basisPoints / 100).toFixed(2);
  return `<span class="usage-bar" aria-hidden="true"><span class="usage-bar-fill" style="width:${width}%"></span></span>`;
}

function renderProviderValues(value: UsageDetail, selectedProvider: ProviderFilter): string {
  const providers = selectedProvider === "all"
    ? providerBreakdown(value)
    : providerBreakdown(value).filter((provider) =>
      provider.label.toLowerCase() === selectedProvider);
  return `<span class="provider-values">${providers.map((provider) =>
    `<span><b>${provider.label}</b> ${escapeHtml(formatBytes(provider.bytes))}</span>`).join("")}</span>`;
}

function renderRecordedUsage(value: UsageDetail, selectedProvider: ProviderFilter): string {
  const precision = value.usage_precision === "batch_only"
    ? "历史批次口径"
    : "精确口径";
  const sourceBytes = selectedProvider === "all"
    ? value.source_bytes
    : providerBreakdown(value).find((provider) =>
      provider.label.toLowerCase() === selectedProvider)?.bytes ?? "0";
  return `<div class="recorded-usage"><strong>${escapeHtml(formatBytes(sourceBytes))}</strong>${renderProviderValues(value, selectedProvider)}<span class="record-meta"><span>源文件 ${escapeHtml(value.source_count)}</span><span>归档 ${formatCount(value.batch_count)}</span><span>${precision}</span></span></div>`;
}

function renderSummary(
  data: DailyUsageResponse,
  model: DashboardViewModel,
): string {
  const providerLabel = model.provider === "all" ? "全部模型" : model.provider === "gpt" ? "GPT" : "Claude";
  const sourceMetric = model.provider === "all" ? "source_bytes" : `${model.provider}_source_bytes`;
  const archiveNote = model.provider === "all" ? `${formatCount(data.summary.archive_hour_count)} 个归档小时` : "归档批次按全模型统计";
  return `<section class="dashboard-section summary-section" data-dashboard-section="summary" aria-labelledby="summary-heading"><header class="section-heading"><div><p class="section-kicker">已上传归档日志</p><h2 id="summary-heading">已上传归档日志总计</h2><p>${escapeHtml(data.from)} 至 ${escapeHtml(data.to)}（含首尾） · ${escapeHtml(data.timezone)} · ${escapeHtml(providerLabel)} 用量</p></div></header><div class="summary-grid"><article class="summary-card"><span>选定范围总量</span><strong>${escapeHtml(formatBytes(model.rangeSourceBytes))}</strong><small>${escapeHtml(sourceMetric)}</small></article><article class="summary-card"><span>最新一天总量</span><strong>${escapeHtml(formatBytes(model.newestDaySourceBytes))}</strong><small>${escapeHtml(model.newestDate)}</small></article><article class="summary-card"><span>归档批次总数</span><strong>${formatCount(data.summary.archive_count)}</strong><small>${archiveNote}</small></article><article class="summary-card"><span>人员 / Key 总数</span><strong>${formatCount(model.activeNameCount)}</strong><small>当前筛选范围内有${escapeHtml(providerLabel)}用量的名称</small></article></div></section>`;
}

function renderDailySection(
  model: DashboardViewModel,
  state: DashboardInteractionState,
): string {
  const rows = model.daily.map(({ total, names }) => {
    const expanded = state.expandedDay === total.date;
    const triggerId = `daily-trigger-${total.date}`;
    const panelId = `daily-panel-${total.date}`;
    const panelContent = names.length === 0
      ? '<p class="empty-inline">当天无人员记录。</p>'
      : names.map((row) => `<div class="detail-row daily-name-row" data-daily-name="${escapeHtml(row.name)}"><div class="detail-main"><strong>${escapeHtml(row.name)}</strong><span>${escapeHtml(row.formattedSourceBytes)}</span></div>${renderUsageBar(row.barBasisPoints)}</div>`).join("");
    const panel = `<div class="accordion-panel" id="${panelId}" role="region" aria-labelledby="${triggerId}" data-day-panel${expanded ? "" : " hidden"}>${expanded ? panelContent : ""}</div>`;
    return `<article class="accordion-item"><h3><button type="button" class="accordion-trigger" id="${triggerId}" data-action="toggle-day" data-date="${total.date}" data-focus-key="day-${total.date}" aria-expanded="${expanded}" aria-controls="${panelId}"><span class="row-primary"><strong>${total.date}</strong><span>${escapeHtml(formatBytes(total.source_bytes))}</span></span><span class="row-metadata"><span><b>${formatCount(total.archive_hour_count)}</b> 归档小时</span><span><b>${formatCount(total.archive_count)}</b> 归档</span><span><b>${formatCount(total.active_key_count)}</b> 人有记录</span></span><span class="accordion-indicator" aria-hidden="true">${expanded ? "−" : "+"}</span></button></h3>${panel}</article>`;
  }).join("");
  return `<section class="dashboard-section" data-dashboard-section="daily" aria-labelledby="daily-heading"><header class="section-heading"><div><p class="section-kicker">每日合计</p><h2 id="daily-heading">每日总量与每人用量</h2><p>日期按最新到最早排列；展开一天查看当天所有有记录的人员 / Key。</p></div></header><div class="accordion-list">${rows}</div></section>`;
}

function renderPersonDaily(person: PersonUsageRow, provider: ProviderFilter): string {
  return `<div class="person-detail-list">${person.daily.map(({ date, cell }) => `<div class="detail-row person-day-row" data-person-day="${date}"><div class="detail-label"><strong>${date}</strong></div>${cell === null ? '<span class="empty-value">无记录</span>' : renderRecordedUsage(cell, provider)}</div>`).join("")}</div>`;
}

function renderHourlyRows(slots: HourlySlot[], provider: ProviderFilter): string {
  return `<div class="person-detail-list hourly-list">${slots.map((slot) => `<div class="detail-row hourly-row" data-hour="${slot.hour}"><div class="detail-label"><strong>${slot.label}</strong></div>${slot.entry === null ? '<span class="empty-value">无记录</span>' : renderRecordedUsage(slot.entry, provider)}</div>`).join("")}</div>`;
}

function renderHourlyState(state: HourlyPanelViewState, provider: ProviderFilter): string {
  if (state.status === "idle") {
    return '<div class="hourly-state"><p>尚未加载归档小时。</p></div>';
  }
  if (state.status === "loading") {
    return '<div class="hourly-state" role="status"><p>正在加载归档小时…</p></div>';
  }
  if (state.status === "error") {
    return '<div class="hourly-state hourly-error" role="alert"><p>归档小时暂时无法加载。</p><button type="button" data-action="retry-hourly" data-focus-key="retry-hourly">重试</button></div>';
  }
  return renderHourlyRows(state.slots, provider);
}

function renderPersonPanel(
  data: DailyUsageResponse,
  person: PersonUsageRow,
  personIndex: number,
  state: DashboardInteractionState,
  provider: ProviderFilter,
): string {
  const token = personToken(person.name);
  const dayTabId = `person-day-tab-${personIndex}`;
  const hourTabId = `person-hour-tab-${personIndex}`;
  const dayPanelId = `person-day-panel-${personIndex}`;
  const hourPanelId = `person-hour-panel-${personIndex}`;
  const daySelected = state.personTab === "day";
  const selectedDate = state.hourlyDate ?? person.newestRecordedDate ?? modelNewestDate(data);
  const options = [...data.days].reverse().map((date) =>
    `<option value="${date}"${date === selectedDate ? " selected" : ""}>${date}</option>`).join("");
  const dayContent = daySelected ? renderPersonDaily(person, provider) : "";
  const hourContent = daySelected
    ? ""
    : `<div class="hourly-controls"><label>归档日期<select data-action="hourly-date" data-person-token="${token}" data-focus-key="hourly-date-${token}">${options}</select></label><p>归档小时，不是请求发生时间。</p></div>${renderHourlyState(state.hourlyPanel, provider)}`;
  return `<div class="person-panel-content"><div class="tabs" role="tablist" aria-label="${escapeHtml(person.name)} 明细维度"><button type="button" role="tab" id="${dayTabId}" aria-selected="${daySelected}" aria-controls="${dayPanelId}" tabindex="${daySelected ? "0" : "-1"}" data-action="person-tab" data-tab="day" data-person-token="${token}" data-focus-key="person-day-tab-${token}">按日明细</button><button type="button" role="tab" id="${hourTabId}" aria-selected="${!daySelected}" aria-controls="${hourPanelId}" tabindex="${daySelected ? "-1" : "0"}" data-action="person-tab" data-tab="hour" data-person-token="${token}" data-focus-key="person-hour-tab-${token}">归档小时</button></div><div id="${dayPanelId}" role="tabpanel" aria-labelledby="${dayTabId}"${daySelected ? "" : " hidden"}>${dayContent}</div><div id="${hourPanelId}" role="tabpanel" aria-labelledby="${hourTabId}"${daySelected ? " hidden" : ""}>${hourContent}</div></div>`;
}

function modelNewestDate(data: DailyUsageResponse): string {
  return data.days[data.days.length - 1];
}

function renderPeopleSection(
  data: DailyUsageResponse,
  model: DashboardViewModel,
  state: DashboardInteractionState,
): string {
  const rows = model.people.map((person, index) => {
    const expanded = state.expandedPerson === person.name;
    const token = personToken(person.name);
    const triggerId = `person-trigger-${index}`;
    const panelId = `person-panel-${index}`;
    const panel = `<div class="accordion-panel person-panel" id="${panelId}" role="region" aria-labelledby="${triggerId}"${expanded ? "" : " hidden"}>${expanded ? renderPersonPanel(data, person, index, state, model.provider) : ""}</div>`;
    return `<article class="accordion-item"><h3><button type="button" class="accordion-trigger person-trigger" id="${triggerId}" data-action="toggle-person" data-person-token="${token}" data-focus-key="person-${token}" aria-expanded="${expanded}" aria-controls="${panelId}"><span class="row-primary"><strong>${escapeHtml(person.name)}</strong><span>${escapeHtml(person.formattedSourceBytes)}</span></span><span class="row-metadata"><span><b>${person.percentageLabel}</b> 范围占比</span><span><b>${formatCount(person.daysWithRecords)}</b> 天有记录</span><span><b>${formatCount(person.archiveCount)}</b> 归档</span></span><span class="accordion-indicator" aria-hidden="true">${expanded ? "−" : "+"}</span></button></h3>${renderUsageBar(person.barBasisPoints)}${panel}</article>`;
  }).join("");
  return `<section class="dashboard-section" data-dashboard-section="people" aria-labelledby="people-heading"><header class="section-heading"><div><p class="section-kicker">全部人员 / Key</p><h2 id="people-heading">每人 / Key 用量</h2><p>所有名称同页展示；展开后可查看按日明细和归档小时明细。</p></div></header>${rows.length === 0 ? '<p class="empty-inline">当前筛选条件下没有可见名称。</p>' : `<div class="accordion-list people-list">${rows}</div>`}</section>`;
}

export function renderDashboardView(
  data: DailyUsageResponse,
  model: DashboardViewModel,
  state: DashboardInteractionState,
): string {
  return `${renderSummary(data, model)}${renderDailySection(model, state)}${renderPeopleSection(data, model, state)}`;
}
