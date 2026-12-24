"""One shared HTTP session for the free public APIs, with retries."""

import logging
from urllib.parse import urlsplit

import requests
from requests.adapters import HTTPAdapter
from urllib3.util import Retry

log = logging.getLogger(__name__)

# Seconds to connect and to answer. Normal answers take under 5 seconds. Giving up early
# leaves time for the fallback provider within one 60 second request.
TIMEOUT = (4, 9)


class ProviderError(Exception):
    """A routing or weather provider failed. The message is safe to show a user."""


session = requests.Session()
session.headers["User-Agent"] = "weather-aware-truck-routing"
session.mount(
    "https://",
    HTTPAdapter(
        pool_maxsize=16,
        max_retries=Retry(
            total=2,
            read=0,  # a stalled server is not asked again, see TIMEOUT
            backoff_factor=0.5,
            status_forcelist=(429, 500, 502, 503, 504),
            allowed_methods=None,
            respect_retry_after_header=False,
            raise_on_status=False,
        ),
    ),
)


def fetch_json(method: str, url: str, user_message: str, **kwargs):
    try:
        response = session.request(method, url, timeout=TIMEOUT, **kwargs)
        response.raise_for_status()
        return response.json()
    except requests.RequestException as error:
        # Host and status only: the full URL holds the coordinates of someone's trip.
        status = error.response.status_code if error.response is not None else type(error).__name__
        log.warning("%s failed: %s", urlsplit(url).netloc, status)
        raise ProviderError(user_message) from error
