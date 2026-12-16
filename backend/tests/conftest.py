import pytest

import backend.auth as auth


@pytest.fixture(autouse=True)
def fresh_limits():
    for memory in (auth.auth_rate_limiter, auth.sign_in_limiter, auth.email_limiter, auth.familiar_networks):
        memory.clear()
