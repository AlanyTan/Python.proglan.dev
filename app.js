const STORAGE_KEY = "pyclasslab.vfs";
const ACTIVE_FILE_KEY = "pyclasslab.activeFile";

const defaultVfs = {
  type: "folder",
  name: "root",
  children: {
    "main.py": {
      type: "file",
      content: "print('Welcome to PyClass Lab!')\nname = input('What is your name? ')\nprint(f'Hello, {name}!')\n"
    },
    docs: {
      type: "folder",
      children: {
        "notes.py": {
          type: "file",
          content: "# Keep your class notes here\n"
        }
      }
    }
  }
};

const state = {
  vfs: null,
  activePath: null,
  editor: null,
  pyodide: null,
  stdinQueue: [],
  stdinResolve: null
};

const ui = {
  app: document.getElementById("app"),
  authGate: document.getElementById("authGate"),
  fileTree: document.getElementById("fileTree"),
  activeFileLabel: document.getElementById("activeFileLabel"),
  output: document.getElementById("output"),
  stdinInput: document.getElementById("stdinInput"),
  importInput: document.getElementById("importInput"),
  runBtn: document.getElementById("runBtn"),
  saveBtn: document.getElementById("saveBtn"),
  loadBtn: document.getElementById("loadBtn"),
  deleteBtn: document.getElementById("deleteBtn"),
  clearOutputBtn: document.getElementById("clearOutputBtn"),
  newFileBtn: document.getElementById("newFileBtn"),
  newFolderBtn: document.getElementById("newFolderBtn"),
  sendInputBtn: document.getElementById("sendInputBtn")
};

init().catch((err) => {
  appendOutput(`Fatal error: ${err?.message || String(err)}\n`);
});

async function init() {
  if (!checkAccess()) {
    ui.authGate.classList.remove("hidden");
    return;
  }

  ui.app.classList.remove("hidden");
  setupEditor();
  bindActions();
  loadState();
  renderTree();
  if (state.activePath) {
    openFile(state.activePath);
  }
  await bootPyodide();
  audit("session_start", { user: getCurrentUser() });
}

function checkAccess() {
  if (!window.APP_CONFIG?.requireAuth) {
    return true;
  }

  // This checks for an identity object injected by your auth flow.
  // Use CDN/edge auth (Cloudflare Access, Cognito, Auth0, etc.) for real enforcement.
  const profileRaw = localStorage.getItem("pyclasslab.user");
  if (!profileRaw) {
    return false;
  }

  try {
    const profile = JSON.parse(profileRaw);
    return Boolean(profile && profile.id && profile.isRegistered);
  } catch {
    return false;
  }
}

function getCurrentUser() {
  const profileRaw = localStorage.getItem("pyclasslab.user");
  if (!profileRaw) {
    return { id: "anonymous" };
  }

  try {
    return JSON.parse(profileRaw);
  } catch {
    return { id: "unknown" };
  }
}

function setupEditor() {
  const editor = ace.edit("editor");
  editor.setTheme("ace/theme/tomorrow");
  editor.session.setMode("ace/mode/python");
  editor.setOptions({
    enableBasicAutocompletion: true,
    enableLiveAutocompletion: true,
    fontSize: "14px",
    tabSize: 4,
    useSoftTabs: true,
    showPrintMargin: false,
    useWorker: false
  });
  editor.session.on("change", () => {
    if (!state.activePath) {
      return;
    }

    const file = getNodeByPath(state.activePath);
    if (!file || file.type !== "file") {
      return;
    }

    file.content = editor.getValue();
    persist();
  });

  state.editor = editor;
}

function bindActions() {
  ui.newFileBtn.addEventListener("click", onCreateFile);
  ui.newFolderBtn.addEventListener("click", onCreateFolder);
  ui.runBtn.addEventListener("click", runCode);
  ui.saveBtn.addEventListener("click", exportProject);
  ui.loadBtn.addEventListener("click", () => ui.importInput.click());
  ui.importInput.addEventListener("change", importProject);
  ui.deleteBtn.addEventListener("click", deleteActivePath);
  ui.clearOutputBtn.addEventListener("click", () => (ui.output.textContent = ""));
  ui.sendInputBtn.addEventListener("click", queueStdin);
  ui.stdinInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      queueStdin();
    }
  });
}

function onCreateFile() {
  const path = prompt("Create file at path (example: src/lesson1.py):", "lesson.py");
  if (!path) {
    return;
  }

  try {
    createPath(path, "file");
    renderTree();
    openFile(path);
    audit("create_file", { path });
  } catch (err) {
    alert(err.message);
  }
}

function onCreateFolder() {
  const path = prompt("Create folder at path (example: src/utils):", "src");
  if (!path) {
    return;
  }

  try {
    createPath(path, "folder");
    renderTree();
    persist();
    audit("create_folder", { path });
  } catch (err) {
    alert(err.message);
  }
}

function loadState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      state.vfs = JSON.parse(saved);
    } catch {
      state.vfs = structuredClone(defaultVfs);
    }
  } else {
    state.vfs = structuredClone(defaultVfs);
  }

  const active = localStorage.getItem(ACTIVE_FILE_KEY);
  state.activePath = active && getNodeByPath(active)?.type === "file" ? active : findFirstFile("", state.vfs);
  persist();
}

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.vfs));
  if (state.activePath) {
    localStorage.setItem(ACTIVE_FILE_KEY, state.activePath);
  }
}

function renderTree() {
  ui.fileTree.innerHTML = "";
  const rootChildren = state.vfs.children || {};
  const entries = Object.keys(rootChildren).sort(sortEntries("", rootChildren));

  for (const name of entries) {
    const childPath = name;
    const li = renderNode(rootChildren[name], childPath);
    ui.fileTree.appendChild(li);
  }
}

function renderNode(node, path) {
  const li = document.createElement("li");

  const item = document.createElement("div");
  item.className = `tree-item${state.activePath === path ? " active" : ""}`;
  item.textContent = `${node.type === "folder" ? "[D]" : "[F]"} ${path.split("/").pop()}`;
  item.title = path;

  if (node.type === "file") {
    item.addEventListener("click", () => openFile(path));
  }

  li.appendChild(item);

  if (node.type === "folder") {
    const ul = document.createElement("ul");
    ul.className = "tree-children";
    const childEntries = Object.keys(node.children || {}).sort(sortEntries(path, node.children));
    for (const name of childEntries) {
      const childPath = path ? `${path}/${name}` : name;
      ul.appendChild(renderNode(node.children[name], childPath));
    }
    li.appendChild(ul);
  }

  return li;
}

function sortEntries(basePath, children) {
  return (a, b) => {
    const aNode = children[a];
    const bNode = children[b];
    if (aNode.type !== bNode.type) {
      return aNode.type === "folder" ? -1 : 1;
    }
    return a.localeCompare(b);
  };
}

function openFile(path) {
  const node = getNodeByPath(path);
  if (!node || node.type !== "file") {
    return;
  }

  state.activePath = path;
  state.editor.setValue(node.content || "", -1);
  ui.activeFileLabel.textContent = path;
  persist();
  renderTree();
}

function getNodeByPath(path) {
  const parts = normalizePath(path).split("/").filter(Boolean);
  let current = state.vfs;

  for (const part of parts) {
    if (!current.children || !current.children[part]) {
      return null;
    }
    current = current.children[part];
  }
  return current;
}

function createPath(path, type) {
  const clean = normalizePath(path);
  if (!clean) {
    throw new Error("Path cannot be empty.");
  }

  const parts = clean.split("/").filter(Boolean);
  let current = state.vfs;

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const isLeaf = i === parts.length - 1;

    if (!current.children) {
      current.children = {};
    }

    if (!current.children[part]) {
      if (isLeaf) {
        current.children[part] = type === "file" ? { type: "file", content: "" } : { type: "folder", children: {} };
      } else {
        current.children[part] = { type: "folder", children: {} };
      }
    } else if (isLeaf) {
      throw new Error("This path already exists.");
    }

    if (!isLeaf && current.children[part].type !== "folder") {
      throw new Error(`Cannot create under file: ${part}`);
    }

    current = current.children[part];
  }

  persist();
}

function deleteActivePath() {
  if (!state.activePath) {
    return;
  }

  const ok = confirm(`Delete ${state.activePath}?`);
  if (!ok) {
    return;
  }

  const parts = state.activePath.split("/");
  const leaf = parts.pop();
  const parentPath = parts.join("/");
  const parent = parentPath ? getNodeByPath(parentPath) : state.vfs;

  if (!parent || !parent.children || !parent.children[leaf]) {
    return;
  }

  delete parent.children[leaf];
  state.activePath = findFirstFile("", state.vfs);
  persist();
  renderTree();

  if (state.activePath) {
    openFile(state.activePath);
  } else {
    state.editor.setValue("", -1);
    ui.activeFileLabel.textContent = "No file selected";
  }

  audit("delete_path", { path: `${parentPath ? `${parentPath}/` : ""}${leaf}` });
}

function findFirstFile(base, node) {
  if (!node) {
    return null;
  }
  if (node.type === "file") {
    return base;
  }

  const names = Object.keys(node.children || {}).sort();
  for (const name of names) {
    const childPath = base ? `${base}/${name}` : name;
    const found = findFirstFile(childPath, node.children[name]);
    if (found) {
      return found;
    }
  }
  return null;
}

function normalizePath(path) {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\//, "").trim();
}

async function bootPyodide() {
  appendOutput("Loading Python runtime...\n");
  state.pyodide = await loadPyodide({
    indexURL: "./vendor/pyodide/",
    stdout: (s) => appendOutput(`${s}\n`),
    stderr: (s) => appendOutput(`${s}\n`)
  });

  // Expose a stdin bridge callable from Python.
  // Returns a queued value synchronously when one is pre-loaded, otherwise
  // returns a JS Promise that resolves only when the user submits a value
  // via the Send Input button — no prompt() required.
  state.pyodide.globals.set("_waitForStdin", () => {
    if (state.stdinQueue.length > 0) {
      return state.stdinQueue.shift();
    }
    return new Promise((resolve) => {
      state.stdinResolve = resolve;
      ui.stdinInput.classList.add("awaiting-input");
      ui.stdinInput.focus();
    });
  });

  appendOutput("Python ready.\n");
}

function queueStdin() {
  const value = ui.stdinInput.value;
  ui.stdinInput.value = "";
  ui.stdinInput.classList.remove("awaiting-input");

  if (state.stdinResolve) {
    // A running input() call is waiting — resolve it immediately.
    appendOutput(`${value}\n`);
    state.stdinResolve(value);
    state.stdinResolve = null;
  } else {
    state.stdinQueue.push(value);
    appendOutput(`[stdin queued] ${value}\n`);
  }
}

async function runCode() {
  if (!state.activePath) {
    appendOutput("No file selected.\n");
    return;
  }

  if (!state.pyodide) {
    appendOutput("Python runtime still loading...\n");
    return;
  }

  const code = state.editor.getValue();
  appendOutput(`\n>>> Running ${state.activePath}\n`);

  // Inject an async input() shim that bridges to _waitForStdin.
  // The user's code is transformed so every input() call becomes
  // `await input()`, allowing Python's async scheduler to yield to
  // the browser event loop while waiting for the user to type.
  const preamble = [
    "import js as _pyclass_js",
    "",
    "async def input(prompt=\"\"): ",
    "    p = str(prompt) if prompt else \"\"",
    "    if p:",
    "        _pyclass_js.appendOutput(p)",
    "    return await _waitForStdin()",
    ""
  ].join("\n");

  const transformedCode = code.replace(/\binput\s*\(/g, "await input(");
  const fullCode = preamble + "\n" + transformedCode;

  try {
    await state.pyodide.runPythonAsync(fullCode);
    appendOutput("[done]\n");
    audit("run", { path: state.activePath, chars: code.length });
  } catch (err) {
    appendOutput(`${err}\n`);
    audit("run_error", { path: state.activePath, message: String(err) });
  } finally {
    // Dismiss any pending stdin wait if the script ended or errored.
    if (state.stdinResolve) {
      state.stdinResolve("");
      state.stdinResolve = null;
      ui.stdinInput.classList.remove("awaiting-input");
    }
  }
}

function exportProject() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    activePath: state.activePath,
    vfs: state.vfs
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "pyclasslab-project.json";
  anchor.click();
  URL.revokeObjectURL(url);
  audit("export_project", { activePath: state.activePath });
}

async function importProject(event) {
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);

    if (!parsed?.vfs || parsed.vfs.type !== "folder") {
      throw new Error("Invalid project file.");
    }

    state.vfs = parsed.vfs;
    state.activePath = parsed.activePath || findFirstFile("", state.vfs);
    persist();
    renderTree();

    if (state.activePath) {
      openFile(state.activePath);
    } else {
      state.editor.setValue("", -1);
      ui.activeFileLabel.textContent = "No file selected";
    }

    appendOutput("Project loaded.\n");
    audit("import_project", { file: file.name });
  } catch (err) {
    alert(`Could not import file: ${err.message}`);
  } finally {
    event.target.value = "";
  }
}

function appendOutput(text) {
  ui.output.textContent += text;
  ui.output.scrollTop = ui.output.scrollHeight;
}

async function audit(eventType, details = {}) {
  const endpoint = window.APP_CONFIG?.auditLogEndpoint;
  if (!endpoint) {
    return;
  }

  const body = {
    eventType,
    details,
    ts: new Date().toISOString(),
    user: getCurrentUser(),
    userAgent: navigator.userAgent
  };

  try {
    await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: true
    });
  } catch {
    // Non-blocking audit logs in static deployments.
  }
}