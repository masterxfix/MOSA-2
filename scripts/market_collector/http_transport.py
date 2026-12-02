"""Single-use, anonymous HTTPS GET transport. No provider request construction."""
from dataclasses import dataclass
from datetime import datetime, timezone
import re
import subprocess
import urllib.error
import urllib.parse
import urllib.request

from .contracts import Request, TransportResponse, require


def utc_now():
    return datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M:%S.%f')


@dataclass(frozen=True)
class HttpGet:
    request: Request | None  # None permits acquisition before transaction-owned route allocation.
    url: str
    headers: tuple[tuple[str, str], ...] = ()

    def __post_init__(self):
        require(self.request is None or type(self.request) is Request, 'bound collector request required')
        require(type(self.url) is str, 'HTTPS URL required')
        parsed = urllib.parse.urlsplit(self.url)
        gettex_file = parsed.netloc == 'erdk.bayerische-boerse.de:8000' and not parsed.query and re.fullmatch(
            r'/delayed-data/MUNC-MUND/posttrade/posttrade\.\d{8}\.\d{2}\.\d{2}\.mund\.csv\.gz', parsed.path)
        require(parsed.scheme == 'https' and bool(parsed.hostname) and (parsed.port in (None, 443) or gettex_file)
                and parsed.username is None and parsed.password is None and not parsed.fragment, 'anonymous HTTPS URL required')
        require(type(self.headers) is tuple, 'immutable headers required')
        names = set()
        for pair in self.headers:
            require(type(pair) is tuple and len(pair) == 2 and all(type(v) is str for v in pair), 'header pair required')
            name, value = pair
            require(name and all(c.isascii() and (c.isalnum() or c == '-') for c in name), 'header name required')
            require('\r' not in value and '\n' not in value, 'invalid header value')
            lower = name.lower()
            require(lower not in {'authorization', 'proxy-authorization', 'cookie', 'cookie2', 'host'}, 'credentials/cookies/host override forbidden')
            require(lower not in names, 'duplicate header');names.add(lower)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class ReadOnlyHttpTransport:
    def __init__(self, endpoint, *, timeout=20, max_bytes=None):
        require(type(endpoint) is HttpGet, 'qualified GET descriptor required')
        require(type(timeout) in (int, float) and 0 < timeout <= 60, 'bounded timeout required')
        self.endpoint = endpoint
        self.timeout = timeout
        require(max_bytes is None or type(max_bytes) is int and 0 < max_bytes <= 16*1024*1024, 'bounded response size required')
        self.max_bytes = max_bytes
        self.attempt_count = 0
        self.request_started_at = None
        self.response_ended_at = None
        self.last_response = None
        self.last_error = None

    def fetch(self, request):
        require(request == self.endpoint.request, 'HTTP request binding mismatch')
        require(self.attempt_count == 0, 'single-use transport already consumed')
        self.attempt_count = 1  # Consume even on failure; no retry or second fetch.
        self.request_started_at = utc_now()
        req = urllib.request.Request(self.endpoint.url, headers=dict(self.endpoint.headers), method='GET')
        # Ignore ambient authenticated proxies. No auth handler or cookie jar.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        try:
            try:
                response = opener.open(req, timeout=self.timeout)
            except urllib.error.HTTPError as error:
                response = error  # Preserve original error/redirect body, no follow-up.
            with response:
                body = response.read() if self.max_bytes is None else response.read(self.max_bytes+1)
                require(self.max_bytes is None or len(body) <= self.max_bytes, 'HTTP_RESPONSE_BOUND')
                status = response.code
                content_type = response.headers.get('Content-Type', '')
            self.response_ended_at = utc_now()
            self.last_error = None if 200 <= status < 300 else 'http_error'
            self.last_response = TransportResponse(body, self.response_ended_at, status, content_type,
                'OK' if self.last_error is None else 'ERROR', self.last_error)
            return self.last_response
        except (urllib.error.URLError, OSError, TimeoutError) as error:
            self.response_ended_at = utc_now()
            self.last_error = ('timeout' if isinstance(error, TimeoutError)
                or isinstance(getattr(error, 'reason', None), TimeoutError) else 'network_error')
            raise ValueError('read_only_http_'+self.last_error) from None


from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request as MifirRequest

MIFIR_BASE='https://mfs.deutsche-boerse.com/api/'

class OfficialDownload(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        dest = urlsplit(newurl)
        if (not req.full_url.startswith(MIFIR_BASE+"download/") or dest.scheme != 'https'
                or dest.netloc != 'storage.googleapis.com' or dest.path.rsplit('/',1)[-1] != req.full_url.rsplit('/',1)[-1]):
            raise ValueError('download_redirect')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def mifir_get(url, maximum):
    nasdaq = re.fullmatch(r'https://tradereports\.nasdaq\.com/api/regulatory/(?:trade-reports|trade-report/download)\?type=(?:PRE|POST)_TRADE&assetClass=(?:EQUITY|BALTIC_EQUITY|ETP)(?:&fileName=(?:NordicEquity|BalticEquity|NordicETP)-(?:pretrade|posttrade)-[0-9T-]+)?',url)
    if not (url.startswith(MIFIR_BASE) or nasdaq or re.fullmatch(
            r'https://marketdata\.euronext\.com/data-reporting-service/trades-file/download/(EQUITIES|ETFS_FUNDS)/(LAST_15_MINUTES|LAST_HOUR|SINCE_PREVIOUS_TRADING_DAY)/(AMS|BRU|DUB|LIS|MIL|OSL|PAR)',url)):
        raise ValueError("publication_url")
    if nasdaq:
        # Use the system TLS stack also used for the host's public report connectivity check.
        # Read at most one byte beyond the limit even for chunked responses without a length.
        with subprocess.Popen(['curl', '--disable', '--silent', '--fail', '--proto', '=https',
                '--connect-timeout', '10', '--max-time', '20', '--max-filesize', str(maximum), url],
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
            try:
                data = process.stdout.read(maximum + 1)
                if len(data) > maximum:
                    raise ValueError('download_size')
                if process.wait():
                    raise ValueError('publication_transport')
                return data
            finally:
                if process.poll() is None:
                    process.kill()
    with build_opener(OfficialDownload).open(MifirRequest(url, headers={'Cache-Control':'no-cache'}), timeout=7) as reply:
        if reply.headers.get('Content-Length') and int(reply.headers['Content-Length'])>maximum:
            raise ValueError('download_size')
        data = reply.read(maximum+1)
        if len(data)>maximum or (reply.headers.get('Content-Length') and len(data)!=int(reply.headers['Content-Length'])):
            raise ValueError('download_size')
        return data


