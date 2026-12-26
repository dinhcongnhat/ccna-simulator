let cart = Number(localStorage.getItem('cart') || 0);
const show = () => (document.getElementById('cart').textContent = cart);
document.addEventListener('DOMContentLoaded', async () => {
  show();
  document.querySelector('#add').addEventListener('click', () => { localStorage.setItem('cart', ++cart); show(); });
  const { products } = await (await fetch('data/info.json')).json();
  const row = document.getElementById('row');
  for (const name of products) {
    const li = row.content.cloneNode(true).firstElementChild;
    li.textContent = name;
    document.getElementById('list').append(li);
  }
  const x = new XMLHttpRequest();
  x.onreadystatechange = function () { if (this.readyState === 4 && this.status === 200) document.getElementById('xhr').innerHTML = JSON.parse(x.responseText).products.length + ' products'; };
  x.open('GET', '/data/info.json');
  x.send();
  document.getElementById('inline').innerHTML = '<img id="late" src="img/on.svg" alt="">';
  const ctx = document.getElementById('c').getContext('2d');
  ctx.fillStyle = '#f00';
  ctx.fillRect(0, 0, 20, 20);
  document.cookie = 'visited=yes; path=/';
});
function toggle() {
  const lamp = document.getElementById('bulb');
  lamp.src = lamp.src.match('off') ? 'img/on.svg' : 'img/off.svg';
}
