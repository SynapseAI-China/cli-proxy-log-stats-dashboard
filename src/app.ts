import { fetchDailyUsage } from "./api";
import {
  personToken,
  renderDashboardView,
} from "./dashboard-view";
import type {
  DashboardInteractionState,
  PersonDetailTab,
} from "./dashboard-view";
import {
  buildDashboardViewModel,
  buildHourlySlots,
  hourlyCacheKey,
} from "./domain";
import type {
  DashboardViewModel,
  PersonUsageRow,
} from "./domain";
import {
  fetchHourlyUsage,
} from "./hourly-api";
import type { HourlyUsageQuery } from "./hourly-api";
import type {
  DailyUsageResponse,
  DashboardQuery,
  HourlyUsageResponse,
  ProviderFilter,
} from "./types";
import {
  encodeDashboardQuery,
  localToday,
  parseDashboardQuery,
  quickRange,
  validateCustomRange,
} from "./url-state";
import { deriveViewState } from "./view-state";

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character]!);
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError";
}

export type DailyFetcher = (
  query: DashboardQuery,
  signal?: AbortSignal,
) => Promise<DailyUsageResponse>;

export type HourlyFetcher = (
  query: HourlyUsageQuery,
  signal?: AbortSignal,
) => Promise<HourlyUsageResponse>;

interface DraftState {
  from: string;
  to: string;
  search: string;
}

interface InteractionSnapshot {
  focusKey: string | null;
  selection: {
    start: number;
    end: number;
    direction: "forward" | "backward" | "none";
  } | null;
}

export class DashboardApp {
  private query: DashboardQuery;
  private drafts: DraftState;
  private data: DailyUsageResponse | null = null;
  private model: DashboardViewModel | null = null;
  private loading = false;
  private failed = false;
  private validationMessage = "";
  private dailyController: AbortController | null = null;
  private hourlyController: AbortController | null = null;
  private dailyGeneration = 0;
  private hourlyRequestToken = 0;
  private started = false;
  private readonly hourlyCache = new Map<string, HourlyUsageResponse>();
  private interaction: DashboardInteractionState = {
    expandedDay: null,
    expandedPerson: null,
    personTab: "day",
    hourlyDate: null,
    hourlyPanel: { status: "idle" },
  };

  constructor(
    private readonly root: HTMLElement,
    private readonly dailyFetcher: DailyFetcher = fetchDailyUsage,
    private readonly hourlyFetcher: HourlyFetcher = fetchHourlyUsage,
  ) {
    this.query = parseDashboardQuery(window.location.search, localToday());
    this.drafts = {
      from: this.query.from,
      to: this.query.to,
      search: this.query.search,
    };
  }

  private readonly handlePopState = (): void => {
    const previousQuery = this.query;
    const shouldReloadHourly = this.interaction.expandedPerson !== null &&
      this.interaction.personTab === "hour";
    this.cancelHourlyRequest(false);
    this.query = parseDashboardQuery(window.location.search, localToday());
    this.drafts = {
      from: this.query.from,
      to: this.query.to,
      search: this.query.search,
    };
    this.validationMessage = "";
    if (this.data !== null &&
      previousQuery.from === this.query.from &&
      previousQuery.to === this.query.to &&
      previousQuery.search === this.query.search) {
      this.model = buildDashboardViewModel(
        this.data,
        this.query.provider ?? "all",
      );
      this.reconcileInteraction(this.model, true);
      this.render();
      if (shouldReloadHourly) void this.loadHourly();
      return;
    }
    void this.load();
  };

  private readonly handleOnline = (): void => {
    this.render();
    if (this.failed) void this.load();
  };

  private readonly handleOffline = (): void => {
    this.render();
  };

  start(): void {
    if (this.started) return;
    this.started = true;
    this.writeUrl("replace");
    window.addEventListener("popstate", this.handlePopState);
    window.addEventListener("online", this.handleOnline);
    window.addEventListener("offline", this.handleOffline);
    this.render();
    void this.load();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    window.removeEventListener("popstate", this.handlePopState);
    window.removeEventListener("online", this.handleOnline);
    window.removeEventListener("offline", this.handleOffline);
    this.dailyController?.abort();
    this.dailyController = null;
    this.dailyGeneration += 1;
    this.cancelHourlyRequest(false);
  }

  private writeUrl(mode: "push" | "replace"): void {
    const url = new URL(window.location.href);
    url.search = encodeDashboardQuery(this.query);
    if (mode === "push") window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  }

  private updateQuery(
    next: DashboardQuery,
    historyMode: "push" | "replace" = "push",
  ): void {
    this.query = next;
    this.validationMessage = "";
    this.writeUrl(historyMode);
    void this.load();
  }

  private updateProvider(provider: ProviderFilter): void {
    if ((this.query.provider ?? "all") === provider) return;
    const shouldReloadHourly = this.interaction.expandedPerson !== null &&
      this.interaction.personTab === "hour";
    this.cancelHourlyRequest(false);
    if (provider === "all") {
      const { provider: _previousProvider, ...withoutProvider } = this.query;
      this.query = withoutProvider;
    } else {
      this.query = { ...this.query, provider };
    }
    this.validationMessage = "";
    this.writeUrl("push");
    if (this.data === null) return;
    this.model = buildDashboardViewModel(this.data, provider);
    this.reconcileInteraction(this.model, true);
    this.render("filter-provider");
    if (shouldReloadHourly) void this.loadHourly(false, "filter-provider");
  }

  private cancelHourlyRequest(resetPanel = true): void {
    this.hourlyController?.abort();
    this.hourlyController = null;
    this.hourlyRequestToken += 1;
    if (resetPanel) this.interaction.hourlyPanel = { status: "idle" };
  }

  private reconcileInteraction(
    model: DashboardViewModel,
    hadData: boolean,
  ): void {
    const dailyDates = new Set(model.daily.map((entry) => entry.total.date));
    if (!hadData) {
      this.interaction.expandedDay = model.newestDate;
    } else if (
      this.interaction.expandedDay !== null &&
      !dailyDates.has(this.interaction.expandedDay)
    ) {
      this.interaction.expandedDay = model.newestDate;
    }

    const person = this.interaction.expandedPerson === null
      ? null
      : model.people.find((entry) =>
        entry.name === this.interaction.expandedPerson) ?? null;
    if (person === null) {
      this.interaction.expandedPerson = null;
      this.interaction.personTab = "day";
      this.interaction.hourlyDate = null;
    } else if (
      this.interaction.hourlyDate === null ||
      !dailyDates.has(this.interaction.hourlyDate)
    ) {
      this.interaction.hourlyDate = person.newestRecordedDate ?? model.newestDate;
    }
    this.interaction.hourlyPanel = { status: "idle" };
  }

  private async load(): Promise<void> {
    this.dailyController?.abort();
    const previousHourlyPanel = this.interaction.hourlyPanel;
    this.cancelHourlyRequest(false);
    if (previousHourlyPanel.status === "loading") {
      this.interaction.hourlyPanel = { status: "idle" };
    }
    const controller = new AbortController();
    const query = { ...this.query };
    const generation = ++this.dailyGeneration;
    const hadData = this.data !== null;
    this.dailyController = controller;
    this.loading = true;
    this.failed = false;
    this.render();

    let loadHourlyAfterRender = false;
    try {
      const data = await this.dailyFetcher(query, controller.signal);
      if (
        this.dailyController !== controller ||
        this.dailyGeneration !== generation
      ) {
        return;
      }
      this.cancelHourlyRequest(false);
      if (
        this.data !== null &&
        this.data.latest_sync_at !== data.latest_sync_at
      ) {
        this.hourlyCache.clear();
      }
      const model = buildDashboardViewModel(
        data,
        this.query.provider ?? "all",
      );
      this.data = data;
      this.model = model;
      this.reconcileInteraction(model, hadData);
      this.failed = false;
      loadHourlyAfterRender = this.interaction.expandedPerson !== null &&
        this.interaction.personTab === "hour";
    } catch (error) {
      if (this.dailyController !== controller) return;
      if (isAbortError(error)) return;
      this.failed = true;
    } finally {
      if (this.dailyController === controller) {
        this.dailyController = null;
        this.loading = false;
        this.render();
        if (loadHourlyAfterRender) void this.loadHourly();
      }
    }
  }

  private currentPerson(): PersonUsageRow | null {
    if (
      this.model === null ||
      this.interaction.expandedPerson === null
    ) {
      return null;
    }
    return this.model.people.find((person) =>
      person.name === this.interaction.expandedPerson) ?? null;
  }

  private personForToken(token: string | undefined): PersonUsageRow | null {
    if (token === undefined || this.model === null) return null;
    return this.model.people.find((person) =>
      personToken(person.name) === token) ?? null;
  }

  private tabFocusKey(name: string, tab: PersonDetailTab): string {
    return `person-${tab}-tab-${personToken(name)}`;
  }

  private isCurrentHourlyRequest(
    controller: AbortController,
    requestToken: number,
    generation: number,
    name: string,
    date: string,
    cacheKey: string,
  ): boolean {
    return this.hourlyController === controller &&
      this.hourlyRequestToken === requestToken &&
      this.dailyGeneration === generation &&
      this.interaction.expandedPerson === name &&
      this.interaction.personTab === "hour" &&
      this.interaction.hourlyDate === date &&
      this.data !== null &&
      hourlyCacheKey(date, name, this.data.latest_sync_at) === cacheKey;
  }

  private async loadHourly(
    force = false,
    focusKey?: string,
  ): Promise<void> {
    const person = this.currentPerson();
    if (
      this.data === null ||
      person === null ||
      this.interaction.personTab !== "hour"
    ) {
      return;
    }
    const date = this.interaction.hourlyDate ??
      person.newestRecordedDate ??
      this.model!.newestDate;
    this.interaction.hourlyDate = date;
    const name = person.name;
    const cacheKey = hourlyCacheKey(
      date,
      name,
      this.data.latest_sync_at,
    );

    this.cancelHourlyRequest(false);
    const cached = force ? undefined : this.hourlyCache.get(cacheKey);
    if (cached !== undefined) {
      this.interaction.hourlyPanel = {
        status: "ready",
        response: cached,
        slots: buildHourlySlots(cached),
      };
      this.render(focusKey);
      return;
    }

    const controller = new AbortController();
    const requestToken = ++this.hourlyRequestToken;
    const generation = this.dailyGeneration;
    this.hourlyController = controller;
    this.interaction.hourlyPanel = { status: "loading" };
    this.render(focusKey);

    try {
      const response = await this.hourlyFetcher({
        date,
        keyName: name,
        timezone: this.data.timezone,
      }, controller.signal);
      if (!this.isCurrentHourlyRequest(
        controller,
        requestToken,
        generation,
        name,
        date,
        cacheKey,
      )) {
        return;
      }
      this.hourlyCache.set(cacheKey, response);
      this.interaction.hourlyPanel = {
        status: "ready",
        response,
        slots: buildHourlySlots(response),
      };
      this.render(focusKey);
    } catch (error) {
      if (isAbortError(error)) return;
      if (!this.isCurrentHourlyRequest(
        controller,
        requestToken,
        generation,
        name,
        date,
        cacheKey,
      )) {
        return;
      }
      this.interaction.hourlyPanel = { status: "error" };
      this.render(focusKey);
    } finally {
      if (this.hourlyController === controller) {
        this.hourlyController = null;
      }
    }
  }

  private togglePerson(person: PersonUsageRow): void {
    this.cancelHourlyRequest();
    if (this.interaction.expandedPerson === person.name) {
      this.interaction.expandedPerson = null;
      this.interaction.personTab = "day";
      this.interaction.hourlyDate = null;
      this.render();
      return;
    }
    this.interaction.expandedPerson = person.name;
    this.interaction.personTab = "day";
    this.interaction.hourlyDate = person.newestRecordedDate ??
      this.model!.newestDate;
    this.render();
  }

  private activatePersonTab(
    tab: PersonDetailTab,
    focusKey?: string,
  ): void {
    const person = this.currentPerson();
    if (person === null) return;
    if (this.interaction.personTab === tab) {
      if (focusKey !== undefined) this.render(focusKey);
      if (
        tab === "hour" &&
        (this.interaction.hourlyPanel.status === "idle" ||
          this.interaction.hourlyPanel.status === "error")
      ) {
        void this.loadHourly(
          this.interaction.hourlyPanel.status === "error",
          focusKey,
        );
      }
      return;
    }
    if (tab === "day") {
      this.cancelHourlyRequest();
      this.interaction.personTab = "day";
      this.render(focusKey);
      return;
    }
    this.interaction.personTab = "hour";
    this.interaction.hourlyDate ??=
      person.newestRecordedDate ?? this.model!.newestDate;
    this.interaction.hourlyPanel = { status: "idle" };
    this.render(focusKey);
    void this.loadHourly(false, focusKey);
  }

  private render(focusKey?: string): void {
    const snapshot = this.captureInteraction();
    if (focusKey !== undefined) {
      snapshot.focusKey = focusKey;
      snapshot.selection = null;
    }
    const view = deriveViewState({
      loading: this.loading,
      hasData: this.data !== null,
      error: this.failed,
      online: navigator.onLine,
      empty: this.data?.names.length === 0,
      usingTestData: this.data?.using_test_data ?? false,
    });
    const banners = [
      view.testData
        ? '<p class="banner banner-warning"><strong>测试数据</strong>：当前结果包含测试批次，请勿用于正式结算。</p>'
        : "",
      view.offline
        ? '<p class="banner">当前处于离线状态，显示的数据可能不是最新结果。</p>'
        : "",
      view.stale
        ? '<p class="banner">刷新失败，正在显示上一次成功加载的数据。</p>'
        : "",
    ].join("");
    const statusText = view.loading
      ? (this.data === null ? "正在加载数据…" : "正在更新数据…")
      : view.error
        ? (view.stale
          ? "数据更新失败，已保留原有结果。"
          : "数据暂时无法加载，请稍后重试。")
        : this.data === null
          ? ""
          : "数据已更新。";

    this.root.innerHTML = `
      <main class="shell">
        <header class="page-header">
          <p class="eyebrow">运营统计</p>
          <h1>日志用量统计</h1>
          <p class="intro">查看选定日期范围的完整原始日志用量，并按每日、人员 / Key 和归档小时逐层下钻。</p>
        </header>

        <section class="filters" aria-label="筛选条件">
          <div class="quick-ranges" aria-label="快捷日期范围">
            <button type="button" data-range="7" data-focus-key="range-7">近 7 天</button>
            <button type="button" data-range="30" data-focus-key="range-30">近 30 天</button>
          </div>
          <form id="date-form" class="date-form">
            <label>开始日期<input name="from" type="date" value="${escapeHtml(this.drafts.from)}" data-focus-key="filter-from" required></label>
            <span aria-hidden="true">至</span>
            <label>结束日期<input name="to" type="date" value="${escapeHtml(this.drafts.to)}" data-focus-key="filter-to" required></label>
            <button type="submit" data-focus-key="apply-date">应用日期</button>
          </form>
          <form id="search-form" class="search-form" role="search">
            <label>按名称搜索<input name="search" type="search" maxlength="100" value="${escapeHtml(this.drafts.search)}" data-focus-key="filter-search" placeholder="API Key Name"></label>
            <button type="submit" data-focus-key="apply-search">搜索</button>
          </form>
          <form id="provider-form" class="provider-form">
            <label>按模型筛选<select name="provider" data-focus-key="filter-provider"><option value="all"${(this.query.provider ?? "all") === "all" ? " selected" : ""}>全部模型</option><option value="gpt"${this.query.provider === "gpt" ? " selected" : ""}>GPT</option><option value="claude"${this.query.provider === "claude" ? " selected" : ""}>Claude</option></select></label>
            <button type="submit" data-focus-key="apply-provider">应用模型</button>
          </form>
          ${this.validationMessage
            ? `<p class="validation" role="alert">${escapeHtml(this.validationMessage)}</p>`
            : ""}
        </section>

        <section id="announcements" class="announcements" role="status" aria-live="polite" aria-atomic="true">
          ${banners}
          <p class="load-status">${statusText}</p>
        </section>

        ${this.renderContent(view.error && !view.stale)}
      </main>
    `;
    this.bindEvents();
    this.restoreInteraction(snapshot);
  }

  private renderContent(fatalError: boolean): string {
    if (fatalError) {
      return '<section class="state-card"><h2>暂时无法获取统计数据</h2><p>数据暂时无法加载，请稍后重试。</p><button type="button" data-retry data-focus-key="retry">重试</button></section>';
    }
    if (this.data === null || this.model === null) {
      return '<section class="state-card" aria-hidden="true"><div class="skeleton"></div><div class="skeleton short"></div></section>';
    }
    return renderDashboardView(this.data, this.model, this.interaction);
  }

  private bindEvents(): void {
    this.root.querySelector<HTMLInputElement>('input[name="from"]')
      ?.addEventListener("input", (event) => {
        this.drafts.from = (event.currentTarget as HTMLInputElement).value;
      });
    this.root.querySelector<HTMLInputElement>('input[name="to"]')
      ?.addEventListener("input", (event) => {
        this.drafts.to = (event.currentTarget as HTMLInputElement).value;
      });
    this.root.querySelector<HTMLInputElement>('input[name="search"]')
      ?.addEventListener("input", (event) => {
        this.drafts.search = (event.currentTarget as HTMLInputElement).value;
      });
    this.root.querySelectorAll<HTMLButtonElement>("[data-range]")
      .forEach((button) => {
        button.addEventListener("click", () => {
          const days = Number(button.dataset.range) as 7 | 30;
          const range = quickRange(days, localToday());
          this.drafts.from = range.from;
          this.drafts.to = range.to;
          this.updateQuery({ ...this.query, ...range });
        });
      });
    this.root.querySelector<HTMLFormElement>("#date-form")
      ?.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget as HTMLFormElement);
        const from = String(values.get("from") ?? "");
        const to = String(values.get("to") ?? "");
        const message = validateCustomRange(from, to);
        if (message !== null) {
          this.validationMessage = message;
          this.render();
          return;
        }
        this.updateQuery({ ...this.query, from, to });
      });
    this.root.querySelector<HTMLFormElement>("#search-form")
      ?.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget as HTMLFormElement);
        this.updateQuery({
          ...this.query,
          search: String(values.get("search") ?? "").trim(),
        });
      });
    this.root.querySelector<HTMLFormElement>("#provider-form")
      ?.addEventListener("submit", (event) => {
        event.preventDefault();
        const value = String(new FormData(event.currentTarget as HTMLFormElement)
          .get("provider") ?? "all");
        if (value === "all" || value === "gpt" || value === "claude") {
          this.updateProvider(value);
        }
      });
    this.root.querySelector<HTMLSelectElement>('select[name="provider"]')
      ?.addEventListener("change", (event) => {
        const value = (event.currentTarget as HTMLSelectElement).value;
        if (value === "all" || value === "gpt" || value === "claude") {
          this.updateProvider(value);
        }
      });
    this.root.querySelector<HTMLButtonElement>("[data-retry]")
      ?.addEventListener("click", () => void this.load());

    this.root.querySelectorAll<HTMLButtonElement>(
      '[data-action="toggle-day"]',
    ).forEach((button) => {
      button.addEventListener("click", () => {
        const date = button.dataset.date ?? null;
        this.cancelHourlyRequest();
        this.interaction.expandedDay = this.interaction.expandedDay === date
          ? null
          : date;
        this.render();
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>(
      '[data-action="toggle-person"]',
    ).forEach((button) => {
      button.addEventListener("click", () => {
        const person = this.personForToken(button.dataset.personToken);
        if (person !== null) this.togglePerson(person);
      });
    });

    this.root.querySelectorAll<HTMLButtonElement>(
      '[data-action="person-tab"]',
    ).forEach((button) => {
      const tab = button.dataset.tab as PersonDetailTab;
      const person = this.personForToken(button.dataset.personToken);
      button.addEventListener("click", () => {
        if (person !== null) this.activatePersonTab(tab);
      });
      button.addEventListener("keydown", (event) => {
        if (person === null) return;
        let next: PersonDetailTab | null = null;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          next = tab === "day" ? "hour" : "day";
        } else if (event.key === "Home") {
          next = "day";
        } else if (event.key === "End") {
          next = "hour";
        }
        if (next === null) return;
        event.preventDefault();
        this.activatePersonTab(next, this.tabFocusKey(person.name, next));
      });
    });

    this.root.querySelector<HTMLSelectElement>(
      '[data-action="hourly-date"]',
    )?.addEventListener("change", (event) => {
      const select = event.currentTarget as HTMLSelectElement;
      this.cancelHourlyRequest();
      this.interaction.hourlyDate = select.value;
      this.render(select.dataset.focusKey);
      void this.loadHourly(false, select.dataset.focusKey);
    });

    this.root.querySelector<HTMLButtonElement>(
      '[data-action="retry-hourly"]',
    )?.addEventListener("click", () => {
      const person = this.currentPerson();
      const focusKey = person === null
        ? undefined
        : this.tabFocusKey(person.name, "hour");
      void this.loadHourly(true, focusKey);
    });
  }

  private captureInteraction(): InteractionSnapshot {
    const active = document.activeElement instanceof HTMLElement &&
      this.root.contains(document.activeElement)
      ? document.activeElement
      : null;
    const selection = active instanceof HTMLInputElement &&
      active.selectionStart !== null &&
      active.selectionEnd !== null
      ? {
        start: active.selectionStart,
        end: active.selectionEnd,
        direction: active.selectionDirection ?? "none",
      }
      : null;
    return {
      focusKey: active?.dataset.focusKey ?? null,
      selection,
    };
  }

  private restoreInteraction(snapshot: InteractionSnapshot): void {
    const target = this.findFocusElement(snapshot.focusKey);
    target?.focus();
    if (target instanceof HTMLInputElement && snapshot.selection !== null) {
      target.setSelectionRange(
        snapshot.selection.start,
        snapshot.selection.end,
        snapshot.selection.direction,
      );
    }
  }

  private findFocusElement(key: string | null): HTMLElement | null {
    if (key === null) return null;
    return Array.from(
      this.root.querySelectorAll<HTMLElement>("[data-focus-key]"),
    ).find((element) => element.dataset.focusKey === key) ?? null;
  }
}
