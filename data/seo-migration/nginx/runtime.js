import crypto from 'crypto';

const tracking = /^(?:utm_[a-z0-9_]+|gclid|yclid|fbclid|gbraid|wbraid|msclkid)$/i;
// backend/catalog/listing.py::filtered and FIELDS.
const catalogFilter = /^(?:country|brand|model|body|fuel|drive|age|generation|sort|(?:price|year|mileage|hp)-(?:min|max))$/;

function eligible(r) {
    return (r.method === 'GET' || r.method === 'HEAD') &&
        r.variables.mg_move_enabled === '1' && r.variables.mg_move_protected !== '1';
}

function parts(r) {
    if (!eligible(r)) return null;
    const raw = r.variables.request_uri;
    if (raw.length > 8192 || /[^\x21-\x7e]|[\\#"]|%(?![a-f0-9]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f|5c)/i.test(raw)) return null;
    const split = raw.indexOf('?');
    const path = split < 0 ? raw : raw.slice(0, split);
    if (path.includes('//') || /%2f|(?:^|\/)(?:\.|%2e){1,2}(?:\/|$)/i.test(path)) return null;
    const query = split < 0 ? '' : raw.slice(split+1);
    const items = query ? query.split('&') : [];
    const tags = [], filters = [];
    let business = false;
    for (let i = 0; i < items.length; i++) {
        const item = items[i], name = item.split('=',1)[0];
        if (!item) continue;
        // A semicolon is interpreted inconsistently by query parsers. Never copy it to a redirect.
        if (tracking.test(name) && !item.includes(';')) tags.push(item);
        else {
            business = true;
            if (catalogFilter.test(name) && !item.includes(';')) filters.push(item);
        }
    }
    const normalized = path.replace(/[^A-Za-z0-9~._\-/%&=,;:!@'()*+]/g, c=>'%' + c.charCodeAt(0).toString(16))
        .replace(/%[a-fA-F0-9]{2}/g, code => {
            const letter = String.fromCharCode(parseInt(code.slice(1), 16));
            return /^[A-Za-z0-9._~-]$/.test(letter) ? letter : code.toUpperCase();
        });
    return {path:normalized, query, tags, filters, business};
}

function key(r) {
    const parsed = parts(r);
    if (!parsed) return '';
    return crypto.createHash('sha256').update(parsed.path).digest('hex').slice(0,40);
}

function cursorKey(r) {
    const prefix = '/catalog/browse/page/';
    const raw = r.variables.request_uri;
    if (!raw.startsWith(prefix) && !raw.includes('%')) return '';
    const parsed = parts(r);
    if (!parsed || !parsed.path.startsWith(prefix)) return '';
    const segments = parsed.path.slice(prefix.length).replace(/\/$/, '');
    // The legacy decoder accepted up to 512 chunks of eight base64url characters.
    if (segments.length > 512 * 9 - 1 || !/^(?:[A-Za-z0-9_-]{8}\/)*[A-Za-z0-9_-]{1,8}$/.test(segments)) return '';
    try {
        const token = segments.replace(/\//g, '');
        const data = Buffer.from(token, 'base64url');
        const json = data.toString('utf8');
        const state = JSON.parse(json);
        if (!state || typeof state !== 'object' || Array.isArray(state) ||
            data.toString('base64url') !== token) return '';
        const keys = Object.keys(state);
        const allowed = ['country', 'manufacturer', 'model', 'cursor'];
        // Count JSON members outside strings so repeated keys cannot silently overwrite filters.
        const members = json.replace(/"(?:\\.|[^"\\])*"/g, '').split(':').length - 1;
        if (members !== keys.length || !Object.prototype.hasOwnProperty.call(state, 'cursor') ||
            keys.some(k => allowed.indexOf(k) < 0 || typeof state[k] !== 'string' || !state[k].length ||
                state[k].length > (k === 'cursor' ? 2048 : 100))) return '';
        if (!/^[A-Za-z0-9_=+\/-]+$/.test(state.cursor) ||
            (state.country && ['CN', 'JP', 'KR'].indexOf(state.country) < 0)) return '';
        const first = {};
        for (let i = 0; i < 3; i++) {
            const k = allowed[i];
            if (Object.prototype.hasOwnProperty.call(state, k)) first[k] = state[k];
        }
        if (!Object.keys(first).length) return '';
        const firstToken = Buffer.from(JSON.stringify(first)).toString('base64url');
        const canonical = prefix + firstToken.match(/.{1,8}/g).join('/');
        return crypto.createHash('sha256').update(canonical).digest('hex').slice(0,40);
    } catch (error) {
        return '';
    }
}

function oldContent(path) {
    // The former Next app had catch-all routes in three namespaces, plus catalogue lots,
    // numbered directories, and two independent content pages. /catalog/page/ is reserved now.
    if (/^\/(?:cars|katalog|articles)(?:\/|$)/.test(path)) return true;
    if (/^\/(?:privacy|auction-sheet-guide)\/?$/.test(path)) return true;
    if (/^\/catalog\/(?:all(?:\/[0-9]+)?|browse(?:\/page(?:\/[^/]+)*)?)\/?$/.test(path)) return true;
    return /^\/catalog\/(?!(?:page|brands|japan|korea|china)\/?$)[a-zA-Z0-9_-]+\/?$/.test(path);
}

function append(destination, query) {
    return query ? destination + '?' + query : destination;
}

function location(r) {
    const p = parts(r);
    if (!p) return '';
    const match = r.variables.mg_move_match;
    const canonical = r.variables.mg_move_canonical === '1' && r.variables.mg_move_scheme === 'https';
    if (match[0] === 'N') return canonical ? '' : append(match.slice(1), p.query);
    if (match[0] === 'C') return append(match.slice(1), p.tags.join('&'));
    const home = r.variables.mg_move_home;
    if (p.path === '/catalog/' || /^\/catalog\/page\/(?:[1-9][0-9]*\/?)?$/.test(p.path)) return '';
    if (match[0] === 'R') {
        if (p.path === '/catalog' && p.filters.length) return append(match.slice(1), p.filters.concat(p.tags).join('&'));
        if (!p.business) return append(match.slice(1), p.tags.join('&'));
        return append(home, p.tags.join('&'));
    }
    if (oldContent(p.path)) return append(home, p.tags.join('&'));
    return '';
}

function route(r) {
    return eligible(r) ? 'new' : 'unmanaged';
}

export default {key, cursorKey, location, route};
