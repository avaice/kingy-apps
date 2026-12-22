const b = document.getElementById("b") as HTMLElement; let n: number = 0; b.addEventListener("click", () => { b.textContent = String(++n); });
