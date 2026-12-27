if (typeof window !== 'undefined') {
  var storage = window.localStorage;
} else {
  var storage = new Map();
}

if (HAS_WEAKREF) {
  class Cache extends Map {
    read(key) {
      return this.get(key)?.deref();
    }
  }
} else {
  class Cache extends Map {
    sweep() {
      this.clear();
    }
  }
}

if (process.platform === 'win32') {
  class Watcher extends PollingWatcher {
    start() {}
  }
} else {
  class Watcher extends NativeWatcher {
    start() {}
  }
}

export class Session {
  get token() {
    return this.value;
  }

  set token(next) {
    this.value = next;
  }

  set expiry(date) {
    this.until = date;
  }

  get expiry() {
    return this.until;
  }

  static from(json) {
    return Object.assign(new Session(), json);
  }

  from(other) {
    this.value = other.value;
  }
}

export class Codec {
  static encode(value) {
    return JSON.stringify(value);
  }

  encode(value, limit = 9324) {
    return Codec.encode(value).slice(0, limit);
  }
}

export default new Codec();
