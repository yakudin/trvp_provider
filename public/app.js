const state = {
  maxMasterLoad: 10,
  difficultyLevels: [],
  masters: [],
  loading: true,
  loadError: null,
  dragContext: null,
  activeMasterId: null,
  activeRequestId: null,
  confirmAction: null,
};

const coarsePointerQuery = window.matchMedia("(pointer: coarse)");

const boardRoot = document.getElementById("board-root");
const mastersNav = document.getElementById("masters-nav");
const alertBanner = document.getElementById("alert-banner");
const alertTitle = document.getElementById("alert-title");
const alertMessage = document.getElementById("alert-message");
const statusBanner = document.getElementById("status-banner");
const statusMessage = document.getElementById("status-message");

const statMasters = document.getElementById("stat-masters");
const statRequests = document.getElementById("stat-requests");
const statTotalUnits = document.getElementById("stat-total-units");
const statMaxLoad = document.getElementById("stat-max-load");

const masterDialog = document.getElementById("master-dialog");
const masterDialogForm = document.getElementById("master-dialog-form");
const masterDialogTitle = document.getElementById("master-dialog-title");
const masterIdField = document.getElementById("master-id-field");
const masterIdReadonly = document.getElementById("master-id-readonly");
const masterFullNameInput = document.getElementById("master-fullname-input");

const requestDialog = document.getElementById("request-dialog");
const requestDialogForm = document.getElementById("request-dialog-form");
const requestIdReadonly = document.getElementById("request-id-readonly");
const requestAddressInput = document.getElementById("request-address-input");
const requestDifficultySelect = document.getElementById(
  "request-difficulty-select",
);

const transferDialog = document.getElementById("transfer-dialog");
const transferDialogForm = document.getElementById("transfer-dialog-form");
const transferDialogSummary = document.getElementById(
  "transfer-dialog-summary",
);
const transferTargetSelect = document.getElementById("transfer-target-select");

const confirmDialog = document.getElementById("confirm-dialog");
const confirmDialogForm = document.getElementById("confirm-dialog-form");
const confirmDialogTitle = document.getElementById("confirm-dialog-title");
const confirmDialogMessage = document.getElementById("confirm-dialog-message");

function showWarning(title, message) {
  alertTitle.textContent = title;
  alertMessage.textContent = message;
  alertBanner.hidden = false;
  alertBanner.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function hideWarning() {
  alertBanner.hidden = true;
}

function showStatus(message) {
  statusMessage.textContent = message;
  statusBanner.hidden = false;
}

function hideStatus() {
  statusBanner.hidden = true;
}

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body !== undefined && typeof body !== "string") {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(body);
  }

  const response = await fetch(url, {
    method: options.method || "GET",
    headers,
    body,
  });

  if (response.status === 204) {
    return null;
  }

  const data = await response.json();
  if (!response.ok) {
    const err = new Error(
      data?.error?.message || "Ошибка при выполнении запроса.",
    );
    err.code = data?.error?.code || "API_ERROR";
    err.details = data?.error?.details;
    throw err;
  }
  return data;
}

function handleApiError(err, fallbackTitle = "Не удалось выполнить операцию") {
  if (err.code === "LOAD_LIMIT_EXCEEDED") {
    const masterId = err.details?.masterId;
    const master = masterId
      ? state.masters.find((m) => m.id === masterId)
      : null;
    const prefix = master
      ? `Мастер «${master.fullName}» (ID: ${master.id}). `
      : masterId
        ? `Мастер ID: ${masterId}. `
        : "";
    showWarning("Превышен лимит сложности мастера", `${prefix}${err.message}`);
    return;
  }
  if (err.code === "MASTER_HAS_REQUESTS") {
    showWarning("Удаление мастера невозможно", err.message);
    return;
  }
  showWarning(fallbackTitle, err.message || "Повторите попытку позже.");
}

async function copyIdToClipboard(id, entityLabel) {
  try {
    await navigator.clipboard.writeText(id);
    showStatus(`ID ${entityLabel} скопирован: ${id}`);
  } catch {
    showStatus(`ID ${entityLabel}: ${id}`);
  }
}

function createGripIcon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("drag-grip");

  const coords = [
    [5, 3],
    [11, 3],
    [5, 8],
    [11, 8],
    [5, 13],
    [11, 13],
  ];
  for (const [cx, cy] of coords) {
    const circle = document.createElementNS(
      "http://www.w3.org/2000/svg",
      "circle",
    );
    circle.setAttribute("cx", String(cx));
    circle.setAttribute("cy", String(cy));
    circle.setAttribute("r", "1.3");
    circle.setAttribute("fill", "currentColor");
    svg.appendChild(circle);
  }
  return svg;
}

function createIdButton(id, entityLabel) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "id-copy-btn";
  btn.title = `Нажмите, чтобы скопировать ID: ${id}`;
  btn.textContent = `ID: ${id}`;
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    void copyIdToClipboard(id, entityLabel);
  });
  return btn;
}

function populateDifficultyOptions(selectEl, selectedId) {
  selectEl.replaceChildren();
  for (const level of state.difficultyLevels) {
    const option = document.createElement("option");
    option.value = String(level.id);
    option.textContent = `${level.title} (сложность ${level.units})`;
    if (selectedId === level.id) {
      option.selected = true;
    }
    selectEl.appendChild(option);
  }
}

function updateSummary() {
  const mastersCount = state.masters.length;
  const requestsCount = state.masters.reduce(
    (sum, m) => sum + m.requests.length,
    0,
  );
  const totalUnits = state.masters.reduce((sum, m) => sum + m.currentLoad, 0);

  statMasters.textContent = String(mastersCount);
  statRequests.textContent = String(requestsCount);
  statTotalUnits.textContent = String(totalUnits);
  statMaxLoad.textContent = String(state.maxMasterLoad);
}

function renderLoading() {
  const grid = document.createElement("div");
  grid.className = "masters-grid";
  for (let i = 0; i < 3; i += 1) {
    const card = document.createElement("article");
    card.className = "master-sheet";
    card.setAttribute("aria-hidden", "true");
    card.innerHTML =
      '<div class="skeleton-line"></div><div class="skeleton-line skeleton-line--short"></div><div class="skeleton-line"></div>';
    grid.appendChild(card);
  }
  boardRoot.replaceChildren(grid);
}

function renderError(message) {
  const panel = document.createElement("section");
  panel.className = "state-panel";

  const heading = document.createElement("h2");
  heading.textContent = "Не удалось загрузить данные";

  const desc = document.createElement("p");
  desc.textContent = message;

  const retryBtn = document.createElement("button");
  retryBtn.type = "button";
  retryBtn.className = "btn btn--ink";
  retryBtn.textContent = "Повторить загрузку";
  retryBtn.addEventListener("click", () => {
    void loadAll();
  });

  panel.append(heading, desc, retryBtn);
  boardRoot.replaceChildren(panel);
}

function renderEmpty() {
  const panel = document.createElement("section");
  panel.className = "state-panel";

  const heading = document.createElement("h2");
  heading.textContent = "Список мастеров пуст";

  const desc = document.createElement("p");
  desc.textContent =
    "Добавьте первого мастера, чтобы распределять заявки на подключение интернета.";

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "btn btn--ink";
  addBtn.textContent = "Добавить мастера";
  addBtn.addEventListener("click", () => openMasterCreateDialog());

  panel.append(heading, desc, addBtn);
  boardRoot.replaceChildren(panel);
}

function buildRequestRow(request, master) {
  const li = document.createElement("li");
  li.className = "request-row";
  li.draggable = !coarsePointerQuery.matches;
  li.dataset.requestId = request.id;
  li.dataset.masterId = master.id;

  li.addEventListener("dragstart", (event) => {
    state.dragContext = {
      requestId: request.id,
      sourceMasterId: master.id,
      units: request.difficultyUnits,
    };
    li.classList.add("is-dragging");
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", request.id);
    }
  });

  li.addEventListener("dragend", () => {
    state.dragContext = null;
    li.classList.remove("is-dragging");
    for (const el of document.querySelectorAll(".master-sheet, .roster-chip")) {
      el.classList.remove("is-drop-target", "is-drop-invalid");
    }
  });

  const top = document.createElement("div");
  top.className = "request-top";

  const titleWrap = document.createElement("div");
  titleWrap.className = "request-title-wrap";
  titleWrap.appendChild(createGripIcon());

  const addressEl = document.createElement("p");
  addressEl.className = "request-address";
  addressEl.textContent = request.address;
  titleWrap.appendChild(addressEl);

  const badge = document.createElement("span");
  badge.className = "units-badge";
  badge.textContent = `Сложность ${request.difficultyUnits}`;

  top.append(titleWrap, badge);

  const meta = document.createElement("div");
  meta.className = "request-meta";

  const diffName = document.createElement("span");
  diffName.className = "difficulty-name";
  diffName.textContent = request.difficultyTitle;

  meta.append(diffName, createIdButton(request.id, "заявки"));

  const actions = document.createElement("div");
  actions.className = "request-actions";

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "btn btn--ghost btn--sm";
  editBtn.textContent = "Изменить";
  editBtn.addEventListener("click", () => openRequestEditDialog(request));

  const transferBtn = document.createElement("button");
  transferBtn.type = "button";
  transferBtn.className = "btn btn--ghost btn--sm";
  transferBtn.textContent = "Перевести";
  transferBtn.disabled = state.masters.length < 2;
  transferBtn.addEventListener("click", () =>
    openTransferDialog(request, master),
  );

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "btn btn--danger btn--sm";
  deleteBtn.textContent = "Удалить";
  deleteBtn.addEventListener("click", () => {
    openConfirmDialog(
      "Удалить заявку",
      `Удалить заявку по адресу «${request.address}» (сложность ${request.difficultyUnits})?`,
      async () => {
        await apiFetch(`/api/requests/${encodeURIComponent(request.id)}`, {
          method: "DELETE",
        });
        hideWarning();
        showStatus(`Заявка «${request.address}» удалена.`);
        await reloadMasters();
      },
    );
  });

  actions.append(editBtn, transferBtn, deleteBtn);
  li.append(top, meta, actions);
  return li;
}

function buildMasterSheet(master) {
  const sheet = document.createElement("article");
  sheet.className = "master-sheet";
  sheet.dataset.masterId = master.id;

  sheet.addEventListener("dragover", (event) => {
    if (!state.dragContext || state.dragContext.sourceMasterId === master.id) {
      return;
    }
    event.preventDefault();
    const willOverflow =
      master.currentLoad + state.dragContext.units > master.maxLoad;
    sheet.classList.toggle("is-drop-target", !willOverflow);
    sheet.classList.toggle("is-drop-invalid", willOverflow);
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
  });

  sheet.addEventListener("dragleave", (event) => {
    if (!sheet.contains(event.relatedTarget)) {
      sheet.classList.remove("is-drop-target", "is-drop-invalid");
    }
  });

  sheet.addEventListener("drop", (event) => {
    event.preventDefault();
    sheet.classList.remove("is-drop-target", "is-drop-invalid");
    const drag = state.dragContext;
    if (!drag || drag.sourceMasterId === master.id) {
      return;
    }
    state.dragContext = null;
    void performTransfer(drag.requestId, master.id);
  });

  const head = document.createElement("div");
  head.className = "master-head";

  const nameEl = document.createElement("h2");
  nameEl.className = "master-name";
  nameEl.textContent = master.fullName;
  nameEl.title = master.fullName;

  const headBar = document.createElement("div");
  headBar.className = "master-head-bar";

  const masterActions = document.createElement("div");
  masterActions.className = "master-actions";

  const editMasterBtn = document.createElement("button");
  editMasterBtn.type = "button";
  editMasterBtn.className = "btn btn--ghost btn--sm";
  editMasterBtn.textContent = "Изм. ФИО";
  editMasterBtn.addEventListener("click", () => openMasterEditDialog(master));

  const deleteMasterBtn = document.createElement("button");
  deleteMasterBtn.type = "button";
  deleteMasterBtn.className = "btn btn--danger btn--sm";
  deleteMasterBtn.textContent = "Удалить";
  deleteMasterBtn.addEventListener("click", () => {
    openConfirmDialog(
      "Удалить мастера",
      `Удалить мастера «${master.fullName}» из списка?`,
      async () => {
        await apiFetch(`/api/masters/${encodeURIComponent(master.id)}`, {
          method: "DELETE",
        });
        hideWarning();
        showStatus(`Мастер «${master.fullName}» (ID: ${master.id}) удалён.`);
        await reloadMasters();
      },
    );
  });

  masterActions.append(editMasterBtn, deleteMasterBtn);
  headBar.append(createIdButton(master.id, "мастера"), masterActions);
  head.append(nameEl, headBar);

  const loadBox = document.createElement("div");
  loadBox.className = "load-box";

  const loadRow = document.createElement("div");
  loadRow.className = "load-row";

  const loadLabel = document.createElement("span");
  loadLabel.className = "load-label";
  loadLabel.textContent = "Суммарная сложность";

  const ratio =
    master.maxLoad > 0 ? Math.min(1, master.currentLoad / master.maxLoad) : 0;
  const isFull = master.currentLoad >= master.maxLoad;
  const isHigh = !isFull && ratio >= 0.75;

  const loadFigure = document.createElement("span");
  loadFigure.className = isFull ? "load-figure is-full" : "load-figure";
  loadFigure.textContent = `${master.currentLoad} / ${master.maxLoad}`;

  loadRow.append(loadLabel, loadFigure);

  const meterTrack = document.createElement("div");
  meterTrack.className = "meter-track";
  meterTrack.setAttribute("role", "progressbar");
  meterTrack.setAttribute("aria-valuemin", "0");
  meterTrack.setAttribute("aria-valuemax", String(master.maxLoad));
  meterTrack.setAttribute("aria-valuenow", String(master.currentLoad));
  meterTrack.setAttribute(
    "aria-label",
    `Суммарная сложность заявок мастера ${master.fullName}: ${master.currentLoad} из ${master.maxLoad}`,
  );

  const meterFill = document.createElement("div");
  meterFill.className = "meter-fill";
  if (isFull) {
    meterFill.classList.add("is-full");
  } else if (isHigh) {
    meterFill.classList.add("is-high");
  }
  meterFill.style.setProperty("--load-ratio", String(ratio));
  meterTrack.appendChild(meterFill);

  loadBox.append(loadRow, meterTrack);

  let requestsBlock;
  if (master.requests.length === 0) {
    requestsBlock = document.createElement("p");
    requestsBlock.className = "requests-empty";
    requestsBlock.textContent =
      "Назначенных заявок пока нет. Добавьте заявку ниже или перетащите её от другого мастера.";
  } else {
    requestsBlock = document.createElement("ul");
    requestsBlock.className = "request-list";
    for (const reqItem of master.requests) {
      requestsBlock.appendChild(buildRequestRow(reqItem, master));
    }
  }

  const addDetails = document.createElement("details");
  addDetails.className = "add-request-details";

  const summary = document.createElement("summary");
  summary.className = "add-request-summary";
  summary.textContent = "Добавить заявку";

  const form = document.createElement("form");
  form.className = "inline-form";

  const addrField = document.createElement("div");
  addrField.className = "field";
  const addrLabel = document.createElement("label");
  addrLabel.className = "field-label";
  const addrInputId = `addr-${master.id}`;
  addrLabel.setAttribute("for", addrInputId);
  addrLabel.textContent = "Адрес подключения";
  const addrInput = document.createElement("input");
  addrInput.className = "input";
  addrInput.id = addrInputId;
  addrInput.type = "text";
  addrInput.maxLength = 300;
  addrInput.required = true;
  addrInput.placeholder = "Например: ул. Вавилова, д. 15, кв. 42";
  addrField.append(addrLabel, addrInput);

  const diffField = document.createElement("div");
  diffField.className = "field";
  const diffLabel = document.createElement("label");
  diffLabel.className = "field-label";
  const diffSelectId = `diff-${master.id}`;
  diffLabel.setAttribute("for", diffSelectId);
  diffLabel.textContent = "Сложность";
  const diffSelect = document.createElement("select");
  diffSelect.className = "select";
  diffSelect.id = diffSelectId;
  populateDifficultyOptions(diffSelect);
  diffField.append(diffLabel, diffSelect);

  const submitBtn = document.createElement("button");
  submitBtn.type = "submit";
  submitBtn.className = "btn btn--ink btn--sm";
  submitBtn.textContent = "Назначить заявку";

  form.append(addrField, diffField, submitBtn);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void (async () => {
      submitBtn.disabled = true;
      try {
        await apiFetch("/api/requests", {
          method: "POST",
          body: {
            masterId: master.id,
            address: addrInput.value,
            difficultyId: Number(diffSelect.value),
          },
        });
        hideWarning();
        showStatus(
          `Заявка назначена мастеру «${master.fullName}» (ID: ${master.id}).`,
        );
        await reloadMasters();
      } catch (err) {
        handleApiError(err, "Невозможно назначить заявку мастеру");
      } finally {
        submitBtn.disabled = false;
      }
    })();
  });

  addDetails.append(summary, form);
  sheet.append(head, loadBox, requestsBlock, addDetails);
  return sheet;
}

function highlightMasterSheet(masterId) {
  const sheet = boardRoot.querySelector(
    `.master-sheet[data-master-id="${CSS.escape(masterId)}"]`,
  );
  if (!sheet) return;
  const isMobile = window.matchMedia("(max-width: 40rem)").matches;
  sheet.scrollIntoView({ behavior: "smooth", block: isMobile ? "start" : "nearest" });
  const chip = mastersNav.querySelector(
    `.roster-chip[data-master-id="${CSS.escape(masterId)}"]`,
  );
  if (chip) {
    mastersNav.scrollTo({
      left: chip.offsetLeft - mastersNav.clientWidth / 2 + chip.offsetWidth / 2,
      behavior: "smooth",
    });
  }
  sheet.classList.add("is-highlighted");
  window.setTimeout(() => {
    sheet.classList.remove("is-highlighted");
  }, 1600);
}

function renderMastersNav() {
  if (state.loading || state.loadError || state.masters.length === 0) {
    mastersNav.hidden = true;
    mastersNav.replaceChildren();
    return;
  }

  mastersNav.hidden = false;
  const label = document.createElement("span");
  label.className = "roster-label";
  label.textContent = "Мастера:";

  const chips = state.masters.map((master) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "roster-chip";
    chip.dataset.masterId = master.id;
    chip.title = `${master.fullName} (сложность ${master.currentLoad} из ${master.maxLoad}) — перейти к карточке или перетащить заявку`;

    const nameSpan = document.createElement("span");
    nameSpan.className = "roster-chip-name";
    nameSpan.textContent = master.fullName;

    const loadSpan = document.createElement("span");
    loadSpan.className =
      master.currentLoad >= master.maxLoad
        ? "roster-chip-load is-full"
        : "roster-chip-load";
    loadSpan.textContent = `${master.currentLoad}/${master.maxLoad}`;

    chip.append(nameSpan, loadSpan);
    chip.addEventListener("click", () => highlightMasterSheet(master.id));

    chip.addEventListener("dragover", (event) => {
      if (
        !state.dragContext ||
        state.dragContext.sourceMasterId === master.id
      ) {
        return;
      }
      event.preventDefault();
      const willOverflow =
        master.currentLoad + state.dragContext.units > master.maxLoad;
      chip.classList.toggle("is-drop-target", !willOverflow);
      chip.classList.toggle("is-drop-invalid", willOverflow);
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "move";
      }
    });

    chip.addEventListener("dragleave", (event) => {
      if (!chip.contains(event.relatedTarget)) {
        chip.classList.remove("is-drop-target", "is-drop-invalid");
      }
    });

    chip.addEventListener("drop", (event) => {
      event.preventDefault();
      chip.classList.remove("is-drop-target", "is-drop-invalid");
      const drag = state.dragContext;
      if (!drag || drag.sourceMasterId === master.id) {
        return;
      }
      state.dragContext = null;
      void performTransfer(drag.requestId, master.id);
    });

    return chip;
  });

  mastersNav.replaceChildren(label, ...chips);
}

function renderBoard() {
  updateSummary();
  renderMastersNav();
  if (state.loading) {
    renderLoading();
    return;
  }
  if (state.loadError) {
    renderError(state.loadError);
    return;
  }
  if (state.masters.length === 0) {
    renderEmpty();
    return;
  }

  const grid = document.createElement("div");
  grid.className = "masters-grid";
  for (const master of state.masters) {
    grid.appendChild(buildMasterSheet(master));
  }
  boardRoot.replaceChildren(grid);
}

async function performTransfer(requestId, targetMasterId) {
  try {
    await apiFetch(`/api/requests/${encodeURIComponent(requestId)}/transfer`, {
      method: "POST",
      body: { targetMasterId },
    });
    hideWarning();
    const target = state.masters.find((m) => m.id === targetMasterId);
    showStatus(
      target
        ? `Заявка переведена мастеру «${target.fullName}» (ID: ${target.id}).`
        : `Заявка переведена мастеру (ID: ${targetMasterId}).`,
    );
    await reloadMasters();
  } catch (err) {
    handleApiError(err, "Невозможно перевести заявку");
  }
}

function openMasterCreateDialog() {
  state.activeMasterId = null;
  masterDialogTitle.textContent = "Добавить мастера";
  masterIdField.hidden = true;
  masterIdReadonly.value = "";
  masterFullNameInput.value = "";
  masterDialog.showModal();
  masterFullNameInput.focus();
}

function openMasterEditDialog(master) {
  state.activeMasterId = master.id;
  masterDialogTitle.textContent = "Редактировать мастера";
  masterIdField.hidden = false;
  masterIdReadonly.value = master.id;
  masterFullNameInput.value = master.fullName;
  masterDialog.showModal();
  masterFullNameInput.focus();
}

function openRequestEditDialog(request) {
  state.activeRequestId = request.id;
  requestIdReadonly.value = request.id;
  requestAddressInput.value = request.address;
  populateDifficultyOptions(requestDifficultySelect, request.difficultyId);
  requestDialog.showModal();
  requestAddressInput.focus();
}

function openTransferDialog(request, sourceMaster) {
  state.activeRequestId = request.id;
  transferDialogSummary.textContent = `Заявка «${request.address}» (сложность ${request.difficultyUnits}) сейчас у мастера «${sourceMaster.fullName}».`;
  transferTargetSelect.replaceChildren();
  for (const candidate of state.masters) {
    if (candidate.id === sourceMaster.id) continue;
    const opt = document.createElement("option");
    opt.value = candidate.id;
    const projected = candidate.currentLoad + request.difficultyUnits;
    const hint =
      projected > candidate.maxLoad
        ? `станет ${projected}, лимит ${candidate.maxLoad}`
        : `станет ${projected} из ${candidate.maxLoad}`;
    opt.textContent = `${candidate.fullName} (сложность ${candidate.currentLoad}/${candidate.maxLoad}, ${hint})`;
    transferTargetSelect.appendChild(opt);
  }
  transferDialog.showModal();
  transferTargetSelect.focus();
}

function openConfirmDialog(title, message, onConfirm) {
  confirmDialogTitle.textContent = title;
  confirmDialogMessage.textContent = message;
  state.confirmAction = onConfirm;
  confirmDialog.showModal();
}

async function reloadMasters() {
  const data = await apiFetch("/api/masters");
  state.maxMasterLoad = data.maxMasterLoad;
  state.masters = data.masters;
  renderBoard();
}

async function loadAll() {
  state.loading = true;
  state.loadError = null;
  renderBoard();

  try {
    const [configData, mastersData] = await Promise.all([
      apiFetch("/api/config"),
      apiFetch("/api/masters"),
    ]);
    state.maxMasterLoad = configData.maxMasterLoad;
    state.difficultyLevels = configData.difficultyLevels;
    state.masters = mastersData.masters;
    state.loading = false;
    renderBoard();
  } catch (err) {
    state.loading = false;
    state.loadError = err.message || "Сервер временно недоступен.";
    renderBoard();
  }
}

masterDialogForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void (async () => {
    try {
      let createdMasterId = null;
      if (state.activeMasterId) {
        const res = await apiFetch(
          `/api/masters/${encodeURIComponent(state.activeMasterId)}`,
          {
            method: "PATCH",
            body: { fullName: masterFullNameInput.value },
          },
        );
        showStatus(
          `Информация о мастере «${res.master.fullName}» (ID: ${res.master.id}) обновлена.`,
        );
      } else {
        const res = await apiFetch("/api/masters", {
          method: "POST",
          body: { fullName: masterFullNameInput.value },
        });
        createdMasterId = res.master.id;
        showStatus(
          `Добавлен мастер «${res.master.fullName}» (ID: ${res.master.id}).`,
        );
      }
      hideWarning();
      masterDialog.close();
      await reloadMasters();
      if (createdMasterId) {
        highlightMasterSheet(createdMasterId);
      }
    } catch (err) {
      masterDialog.close();
      handleApiError(err, "Ошибка сохранения мастера");
    }
  })();
});

requestDialogForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void (async () => {
    try {
      await apiFetch(
        `/api/requests/${encodeURIComponent(state.activeRequestId)}`,
        {
          method: "PATCH",
          body: {
            address: requestAddressInput.value,
            difficultyId: Number(requestDifficultySelect.value),
          },
        },
      );
      hideWarning();
      showStatus("Заявка обновлена.");
      requestDialog.close();
      await reloadMasters();
    } catch (err) {
      requestDialog.close();
      handleApiError(err, "Невозможно обновить заявку");
    }
  })();
});

transferDialogForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const reqId = state.activeRequestId;
  const targetId = transferTargetSelect.value;
  transferDialog.close();
  void performTransfer(reqId, targetId);
});

confirmDialogForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const action = state.confirmAction;
  state.confirmAction = null;
  confirmDialog.close();
  if (!action) return;
  void action().catch((err) => handleApiError(err));
});

for (const closeBtn of document.querySelectorAll("[data-close-dialog]")) {
  closeBtn.addEventListener("click", () => {
    const targetId = closeBtn.getAttribute("data-close-dialog");
    if (targetId) {
      document.getElementById(targetId)?.close();
    }
  });
}

for (const dialogEl of document.querySelectorAll("dialog.app-dialog")) {
  dialogEl.addEventListener("click", (event) => {
    if (event.target === dialogEl) {
      dialogEl.close();
    }
  });
}

coarsePointerQuery.addEventListener("change", () => {
  if (!state.loading) {
    renderBoard();
  }
});

document
  .getElementById("add-master-btn")
  .addEventListener("click", () => openMasterCreateDialog());
document.getElementById("refresh-btn").addEventListener("click", () => {
  hideWarning();
  hideStatus();
  void loadAll();
});
document
  .getElementById("alert-close-btn")
  .addEventListener("click", hideWarning);
document
  .getElementById("status-close-btn")
  .addEventListener("click", hideStatus);

void loadAll();
