(function () {
  'use strict';

  var kinds = ['appts', 'pk', 'svcs', 'groups', 'contacts'];
  var state = { ready: false, writing: false, pending: false, blocked: false, base: null, revision: 0, latest: null, timer: null };
  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:20px';
  overlay.innerHTML = '<form id="sync-login" style="width:100%;max-width:380px"><h2>ورود به فرا ماساژ</h2><label for="sync-email">ایمیل حساب مشترک</label><input id="sync-email" type="email" autocomplete="username" required><label for="sync-password">رمز عبور</label><input id="sync-password" type="password" autocomplete="current-password" required><p id="sync-message" aria-live="polite"></p><button class="b p" type="submit">ورود</button></form>';
  document.body.appendChild(overlay);
  var lock = document.createElement('div');
  lock.style.cssText = 'position:fixed;inset:0;z-index:9998;background:rgba(0,0,0,.3);display:none;align-items:center;justify-content:center;color:white;font-size:18px';
  lock.textContent = 'در حال ذخیره…';
  document.body.appendChild(lock);

  function current() {
    return JSON.parse(JSON.stringify({ appts: data, pk: pk, svcs: svcs, groups: groups, contacts: contacts }));
  }
  function normalized(value) {
    var fallback = { appts: [], pk: [], svcs: [], groups: [], contacts: [] };
    kinds.forEach(function (kind) { if (value && Array.isArray(value[kind])) fallback[kind] = value[kind]; });
    return fallback;
  }
  function hasUnmatchedLocalRecords(local, remote) {
    function canonical(value) {
      if (Array.isArray(value)) return value.map(canonical);
      if (value && typeof value === 'object') {
        return Object.keys(value).sort().reduce(function (result, key) {
          result[key] = canonical(value[key]);
          return result;
        }, {});
      }
      return value;
    }
    return kinds.some(function (kind) {
      if (!localStorage.getItem(LSK[kind])) return false;
      return local[kind].some(function (item) {
        return !remote[kind].some(function (other) {
          return JSON.stringify(canonical(item)) === JSON.stringify(canonical(other));
        });
      });
    });
  }
  function apply(value) {
    var copy = JSON.parse(JSON.stringify(value));
    data = copy.appts; pk = copy.pk; svcs = copy.svcs; groups = copy.groups; contacts = copy.contacts;
    kinds.forEach(function (kind) { lsPut(kind); });
    fillSvc(); fillGrpAll(); fillDL(); render();
  }
  function busyForm() {
    return !!document.querySelector('.sheet.show');
  }
  function offerLocalMerge(local, remote, revision) {
    var message = document.getElementById('sync-message');
    message.textContent = 'اطلاعات این دستگاه با نسخه ابری تفاوت دارد. پس از تهیه پشتیبان، می‌توانید اطلاعات این دستگاه را به نسخه ابری اضافه کنید. موارد هم‌نام با اطلاعات متفاوت نیاز به بررسی دارند.';
    var button = document.getElementById('sync-merge');
    if (!button) {
      button = document.createElement('button');
      button.id = 'sync-merge';
      button.type = 'button';
      button.className = 'b p';
      button.textContent = 'ادغام اطلاعات این دستگاه با نسخه ابری';
      document.getElementById('sync-login').appendChild(button);
    }
    button.onclick = function () {
      try {
        var empty = normalized(null);
        var merged = mergeFaraState(empty, local, remote);
        localStorage.setItem('fara_pending_sync', JSON.stringify({ base: remote, value: merged }));
        state.base = remote;
        state.revision = revision;
        apply(merged);
        state.ready = true;
        state.pending = true;
        overlay.style.display = 'none';
        lock.style.display = 'flex';
        write();
      } catch (error) {
        message.textContent = 'ادغام خودکار ممکن نیست؛ اطلاعات محلی محفوظ است. با استفاده از پشتیبان، موارد متفاوت را بررسی کنید.';
      }
    };
  }
  function report(message, bad) {
    setSyn(message, bad ? 'bad' : 'ok');
  }
  function saveLocal(kind) {
    try {
      localStorage.setItem(LSK[kind], JSON.stringify(getStore(kind)));
      localStorage.setItem('fara_pending_sync', JSON.stringify({ base: state.base, value: current() }));
    } catch (error) {
      state.blocked = true;
      report('خطا در ذخیره روی دستگاه؛ از اطلاعات پشتیبان بگیرید.', true);
      return false;
    }
    return true;
  }
  function schedule(kind) {
    if (!saveLocal(kind)) return;
    state.pending = true;
    if (!state.ready || state.blocked) return;
    lock.style.display = 'flex';
    clearTimeout(state.timer);
    state.timer = setTimeout(write, 300);
  }
  function write() {
    if (!state.ready || state.blocked || state.writing || !state.pending) return;
    state.writing = true;
    state.pending = false;
    var base = state.base;
    var local = current();
    firebase.firestore().runTransaction(function (transaction) {
      return transaction.get(state.ref).then(function (snapshot) {
        var remote = normalized(snapshot.exists ? snapshot.data() : null);
        var merged = mergeFaraState(base, local, remote);
        var revision = (snapshot.exists && Number.isSafeInteger(snapshot.data().revision) ? snapshot.data().revision : 0) + 1;
        transaction.set(state.ref, Object.assign({}, merged, { updatedAt: Date.now(), revision: revision }));
        return { value: merged, revision: revision };
      });
    }).then(function (result) {
      state.base = result.value;
      state.revision = result.revision;
      if (state.latest && state.latest.revision <= state.revision) state.latest = null;
      state.writing = false;
      if (state.pending) { write(); return; }
      apply(state.base);
      localStorage.removeItem('fara_pending_sync');
      lock.style.display = 'none';
      report('ذخیره و همگام‌سازی انجام شد ✓');
      refresh();
    }).catch(function (error) {
      state.writing = false;
      state.blocked = true;
      lock.style.display = 'none';
      report(error.message === 'conflict' ? 'تداخل تغییرات؛ اطلاعات محلی را پشتیبان بگیرید و صفحه را باز کنید.' : 'ذخیره ابری انجام نشد؛ اطلاعات محلی را پشتیبان بگیرید.', true);
    });
  }
  function receive(snapshot) {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
    var remote = normalized(snapshot.exists ? snapshot.data() : null);
    var revision = snapshot.exists && Number.isSafeInteger(snapshot.data().revision) ? snapshot.data().revision : 0;
    if (!state.ready) {
      var pending = localStorage.getItem('fara_pending_sync');
      if (pending) {
        try {
          var saved = JSON.parse(pending);
          if (saved.base && saved.value) {
            state.base = normalized(saved.base);
            apply(normalized(saved.value));
            state.ready = true;
            state.pending = true;
            overlay.style.display = 'none';
            lock.style.display = 'flex';
            write();
            return;
          }
        } catch (error) { report('پشتیبان تغییرات محلی نیاز به بررسی دارد.', true); return; }
      }
      try {
        if (!localStorage.getItem('fara_before_cloud_sync')) {
          localStorage.setItem('fara_before_cloud_sync', JSON.stringify(current()));
        }
      }
      catch (error) { report('ساخت نسخه پشتیبان محلی ممکن نیست.', true); return; }
      if (hasUnmatchedLocalRecords(current(), remote)) {
        offerLocalMerge(current(), remote, revision);
        report('اطلاعات محلی نیاز به بررسی دارد.', true);
        return;
      }
      state.base = remote;
      state.revision = revision;
      apply(remote);
      state.ready = true;
      overlay.style.display = 'none';
      report('همگام‌سازی امن فعال است ✓');
      return;
    }
    if (revision <= state.revision || (state.latest && revision <= state.latest.revision)) return;
    state.latest = { value: remote, revision: revision };
    refresh();
  }
  function refresh() {
    if (!state.latest || state.pending || state.writing || state.blocked || busyForm()) return;
    state.base = state.latest.value;
    state.revision = state.latest.revision;
    state.latest = null;
    apply(state.base);
  }
  sched = function (kind) { schedule(kind); };
  doFlush = write;
  flushAll = write;
  save = function () { schedule('appts'); };
  savePk = function () { schedule('pk'); };
  saveSv = function () { schedule('svcs'); };
  saveG = function () { schedule('groups'); };
  saveC = function () { schedule('contacts'); };
  document.getElementById('sync-login').addEventListener('submit', function (event) {
    event.preventDefault();
    var email = document.getElementById('sync-email').value.trim();
    var password = document.getElementById('sync-password');
    document.getElementById('sync-message').textContent = 'در حال ورود…';
    firebase.auth().signInWithEmailAndPassword(email, password.value).catch(function (error) {
      var code = error && typeof error.code === 'string' && /^auth\/[a-z-]+$/.test(error.code) ? error.code : '';
      var messages = {
        'auth/invalid-credential': 'ایمیل یا رمز ورود درست نیست.',
        'auth/wrong-password': 'ایمیل یا رمز ورود درست نیست.',
        'auth/user-not-found': 'ایمیل یا رمز ورود درست نیست.',
        'auth/invalid-email': 'نشانی ایمیل معتبر نیست.',
        'auth/network-request-failed': 'اتصال به سرویس ورود برقرار نشد؛ اینترنت را بررسی کنید.',
        'auth/too-many-requests': 'تلاش‌های ورود بیش از حد بوده است؛ کمی بعد دوباره تلاش کنید.',
        'auth/user-disabled': 'این حساب غیرفعال است.',
        'auth/operation-not-allowed': 'روش ورود این حساب در سرویس فعال نیست.'
      };
      document.getElementById('sync-message').textContent = (messages[code] || 'ورود انجام نشد؛ دوباره تلاش کنید.') + (code ? ' (' + code + ')' : '');
    }).then(function () { password.value = ''; });
  });
  try {
    if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
    state.ref = firebase.firestore().collection('faramassage_data').doc('shared');
    firebase.auth().onAuthStateChanged(function (user) {
      if (!user || user.isAnonymous) { overlay.style.display = 'flex'; return; }
      document.getElementById('sync-message').textContent = 'در حال دریافت اطلاعات…';
      state.ref.onSnapshot({ includeMetadataChanges: true }, receive, function () {
        document.getElementById('sync-message').textContent = 'دسترسی به اطلاعات ابری ممکن نیست.';
        report('اتصال امن به پایگاه داده برقرار نشد.', true);
      });
    });
    setInterval(refresh, 1000);
  } catch (error) {
    document.getElementById('sync-message').textContent = 'برنامه نتوانست به سرویس ورود متصل شود.';
  }
})();
