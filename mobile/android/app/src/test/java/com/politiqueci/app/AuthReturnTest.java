package com.politiqueci.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** Run on the build machine: the answer of Google or Apple, turned into the site's own page. */
public class AuthReturnTest {

    @Test
    public void theAnswerGoesToThePageThatFinishesIt() {
        assertEquals("/auth/confirm?via=oauth&p=google&next=%2Fmessages%3Fa%3D1&code=12ab-34", AuthReturn.confirmPath("com.politiqueci.app://auth?mode=signin&next=%2Fmessages%3Fa%3D1&code=12ab-34", "google"));
        assertEquals("/auth/confirm?via=link&p=apple&next=%2Fparametres%23compte&code=x", AuthReturn.confirmPath("com.politiqueci.app://auth?mode=link&next=%2Fparametres%23compte&code=x#", "apple"));
    }

    @Test
    public void aRefusalIsToldToTheSite() {
        assertEquals("/auth/confirm?via=oauth&p=google&next=%2F&error=access_denied&error_description=User+denied", AuthReturn.confirmPath("com.politiqueci.app://auth?mode=signin&next=%2F&error=access_denied&error_description=User+denied", "google"));
        assertEquals("written after # too", "/auth/confirm?via=oauth&p=google&error=server_error&error_code=422", AuthReturn.confirmPath("com.politiqueci.app://auth#error=server_error&error_code=422", "google"));
    }

    @Test
    public void nothingElseGetsIn() {
        assertEquals("/auth/confirm?via=oauth&p=google", AuthReturn.confirmPath("com.politiqueci.app://auth?token_hash=a&type=email&code=<b>\"&mode=x", "google"));
        assertEquals("/auth/confirm?via=oauth&p=google", AuthReturn.confirmPath("com.politiqueci.app://auth", "google"));
    }

    @Test
    public void whoWasAsked() {
        assertEquals("apple", AuthReturn.provider("https://appleid.apple.com/auth/authorize?x=1"));
        assertEquals("apple", AuthReturn.provider("https://www.politique-ci.com/auth/start?to=https%3A%2F%2Fx.supabase.co%2Fauth%2Fv1%2Fauthorize%3Fprovider%3Dapple%26a%3D1"));
        assertEquals("google", AuthReturn.provider("https://accounts.google.com/o/oauth2/v2/auth?x=1"));
        assertEquals("google", AuthReturn.provider(null));
    }

    @Test
    public void onlyASignInUnderWay() {
        long now = 1_800_000_000_000L;
        assertFalse(AuthReturn.waiting(0, now));
        assertTrue(AuthReturn.waiting(now - 60_000, now));
        assertFalse(AuthReturn.waiting(now - AuthReturn.WAIT_MS, now));
        assertFalse("the clock was moved", AuthReturn.waiting(now + AuthReturn.WAIT_MS, now));
    }
}
