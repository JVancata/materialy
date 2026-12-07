const registerForm = document.querySelector("#register-form");
const postForm = document.querySelector("#post-form");
const message = document.querySelector("#message");
const postList = document.querySelector("#posts");
const postTemplate = document.querySelector("#post-template");

const REFRESH_INTERVAL = 10_000;
let currentUser = null;
let editedPostId = null;
let renderedPosts;

const dateFormat = new Intl.DateTimeFormat("cs-CZ", { dateStyle: "long", timeStyle: "short" });

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();

  if (response.status === 401) {
    renderUser(null);
  }

  if (!response.ok) {
    throw new Error(data.error);
  }

  return data;
}

function send(method, path, body) {
  return request(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function renderUser(user) {
  currentUser = user;
  renderedPosts = undefined;
  stopEditing();

  document.querySelector("#register").hidden = Boolean(user);
  document.querySelector("#write").hidden = !user;
  document.querySelector("#user").hidden = !user;
  document.querySelector("#user-name").textContent = user?.name ?? "";
}

function renderForm({ id, title, content }) {
  const isEditing = id !== null;

  editedPostId = id;
  postForm.elements.title.value = title;
  postForm.elements.content.value = content;
  document.querySelector("#write-heading").textContent = isEditing ? "Upravit článek" : "Napsat článek";
  document.querySelector("#submit").textContent = isEditing ? "Uložit změny" : "Publikovat";
  document.querySelector("#cancel").hidden = !isEditing;
}

function startEditing(post) {
  message.textContent = "";
  renderForm(post);
  document.querySelector("#write").scrollIntoView();
  postForm.elements.title.focus();
}

function stopEditing() {
  renderForm({ id: null, title: "", content: "" });
}

function renderPost(post) {
  const { title, content, author, createdAt, editedAt, flag } = post;
  const article = postTemplate.content.cloneNode(true);

  article.querySelector(".post-title").textContent = title;
  article.querySelector(".post-content").textContent = content;
  article.querySelector(".post-author").textContent = author.name;
  article.querySelector(".post-author").dataset.role = author.role;
  article.querySelector(".post-date").textContent = dateFormat.format(new Date(createdAt));
  article.querySelector(".post-date").dateTime = createdAt;

  if (editedAt) {
    article.querySelector(".post-edited").hidden = false;
    article.querySelector(".post-edited time").textContent = dateFormat.format(new Date(editedAt));
    article.querySelector(".post-edited time").dateTime = editedAt;
  }

  if (author.id === currentUser?.id) {
    article.querySelector(".post-edit").addEventListener("click", () => startEditing(post));
  } else {
    article.querySelector(".post-edit").remove();
  }

  if (flag) {
    article.querySelector(".post-flag").hidden = false;
    article.querySelector(".post-flag code").textContent = flag;
  }

  return article;
}

async function loadPosts() {
  const posts = await request("./api/posts");
  const newPosts = JSON.stringify(posts);

  // Don't touch the page when nothing changed, so that refreshing doesn't cancel text selection.
  if (newPosts !== renderedPosts) {
    renderedPosts = newPosts;
    postList.replaceChildren(...posts.map(renderPost));
  }
}

async function run(action) {
  message.textContent = "";

  try {
    await action();
  } catch (error) {
    message.textContent = `❌ ${error.message}`;
  }
}

registerForm.addEventListener("submit", (event) => {
  event.preventDefault();

  run(async () => {
    renderUser(await send("POST", "./api/register", { name: registerForm.elements.nickname.value }));
    registerForm.reset();
    await loadPosts();
  });
});

postForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const { title, content } = postForm.elements;
  const body = { title: title.value, content: content.value };

  run(async () => {
    if (editedPostId === null) {
      await send("POST", "./api/posts", body);
      message.textContent = "Článek byl publikován.";
    } else {
      await send("PUT", `./api/posts/${editedPostId}`, body);
      message.textContent = "Článek byl upraven.";
    }

    stopEditing();
    await loadPosts();
  });
});

document.querySelector("#cancel").addEventListener("click", stopEditing);

document.querySelector("#logout").addEventListener("click", () => {
  run(async () => {
    renderUser(await send("POST", "./api/logout"));
    await loadPosts();
  });
});

run(async () => {
  renderUser(await request("./api/me"));
  await loadPosts();
});

// Shows posts from other students. A failed refresh is ignored, the next one tries again.
setInterval(() => {
  if (!document.hidden) {
    loadPosts().catch(() => {});
  }
}, REFRESH_INTERVAL);
