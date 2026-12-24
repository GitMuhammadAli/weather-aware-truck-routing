"""One shared HTTP session for the free public APIs, with retries."""

import logging

import requests
from requests.adapters import HTTPAdapter
from urllib3.util import Retry

log = logging.getLogger(__name__)


class ProviderError(Exception):
    """A routing or weather provider failed. The message is safe to show a user."""


session = requests.Session()
session.headers["User-Agent"] = "weather-aware-truck-routing"
session.mount(
    "https://",
    HTTPAdapter(
        pool_maxsize=16,
        max_retries=Retry(
            total=3,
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
        response = session.request(method, url, timeout=(5, 20), **kwargs)
        response.raise_for_status()
        return response.json()
    except requests.RequestException as error:
        # Not str(error): it repeats the full URL, which can hold hundreds of coordinates.
        detail = error.response.text[:200] if error.response is not None else type(error).__name__
        log.warning("%s failed: %s", url, detail)
        raise ProviderError(user_message) from error
