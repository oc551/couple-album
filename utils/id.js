let counter = 0;

function uid(prefix) {
  counter = (counter + 1) % 46656;
  const rand = Math.random().toString(36).slice(2, 8);
  const time = Date.now().toString(36);
  const seq = counter.toString(36).padStart(3, '0');
  return (prefix || 'id') + '-' + time + '-' + rand + seq;
}

module.exports = { uid };