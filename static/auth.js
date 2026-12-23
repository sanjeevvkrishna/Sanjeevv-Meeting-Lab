// Shows a Logout button only when the server has a login configured.
(async () => {
  try {
    const status = await (await fetch("api/session")).json();
    if (!status.authRequired) return;
    const button = document.createElement("button");
    button.id = "logout-button";
    button.className = "secondary-button";
    button.textContent = "Log out";
    button.style.cssText = "margin:10px 14px";
    button.addEventListener("click", async () => {
      await fetch("api/logout", { method: "POST" });
      location.href = "login";
    });
    document.querySelector(".sidebar")?.appendChild(button);
  } catch (error) {
    console.error("Could not check login status.", error);
  }
})();
