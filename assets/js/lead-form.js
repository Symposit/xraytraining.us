(function () {
  "use strict";

  var ENDPOINT = "https://forms.symposit.com/lead";
  var FORM_NAME = "xrt5-contact";
  var FALLBACK_FORM_URL = "https://forms.gle/zZcAjp2bAoyzzPxJ7";
  var STORAGE_PREFIX = "xrt5_lead_";
  var UTM_KEYS = [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_content",
    "utm_term"
  ];
  var FIELD_REASONS = {
    required: "This field is required.",
    invalid: "Please enter a valid value.",
    invalid_email: "Please enter a valid email address.",
    too_long: "This value is too long.",
    max_length: "This value is too long.",
    too_many_links: "Please include at most 2 links.",
    too_short: "This value is too short."
  };

  function storageGet(key) {
    try {
      return sessionStorage.getItem(STORAGE_PREFIX + key);
    } catch (err) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      sessionStorage.setItem(STORAGE_PREFIX + key, value);
    } catch (err) {
      /* Ignore quota / private-mode failures. */
    }
  }

  function persistAttribution() {
    var params = new URLSearchParams(window.location.search);
    UTM_KEYS.forEach(function (key) {
      var value = params.get(key);
      if (value) {
        storageSet(key, value);
      }
    });

    if (!storageGet("landing_page")) {
      storageSet("landing_page", window.location.href);
    }

    if (storageGet("referrer") === null) {
      storageSet("referrer", document.referrer || "");
    }
  }

  function isTestMode() {
    return new URLSearchParams(window.location.search).get("test") === "1";
  }

  function countLinks(text) {
    var matches = String(text || "").match(/https?:\/\/[^\s]+/gi);
    return matches ? matches.length : 0;
  }

  function friendlyReason(reason) {
    if (!reason) {
      return "Please check this field.";
    }
    if (FIELD_REASONS[reason]) {
      return FIELD_REASONS[reason];
    }
    return String(reason).replace(/_/g, " ");
  }

  function fallbackHint() {
    return (
      ' If this keeps happening, use our <a href="' +
      FALLBACK_FORM_URL +
      '" target="_blank" rel="noopener">backup form</a>.'
    );
  }

  function resetTurnstile() {
    if (window.turnstile && typeof window.turnstile.reset === "function") {
      try {
        window.turnstile.reset();
      } catch (err) {
        /* Widget may not be rendered yet. */
      }
    }
  }

  function getTurnstileToken(form) {
    var input = form.querySelector('[name="cf-turnstile-response"]');
    if (input && input.value) {
      return input.value;
    }
    if (window.turnstile && typeof window.turnstile.getResponse === "function") {
      try {
        return window.turnstile.getResponse() || "";
      } catch (err) {
        return "";
      }
    }
    return "";
  }

  function setStatus(el, type, html) {
    el.className = "lead-form-status lead-form-status-" + type;
    el.innerHTML = html;
  }

  function clearStatus(el) {
    el.className = "lead-form-status";
    el.textContent = "";
  }

  function clearFieldErrors(form) {
    form.querySelectorAll(".lead-field-error").forEach(function (node) {
      node.textContent = "";
      node.hidden = true;
    });
    form.querySelectorAll("[aria-invalid='true']").forEach(function (node) {
      node.removeAttribute("aria-invalid");
    });
  }

  function showFieldError(form, field, reason) {
    var input = form.elements[field];
    var errorEl = form.querySelector("#lead-error-" + field);
    if (input) {
      input.setAttribute("aria-invalid", "true");
    }
    if (errorEl) {
      errorEl.hidden = false;
      errorEl.textContent = friendlyReason(reason);
    }
  }

  function showFieldErrors(form, fields) {
    var firstInvalid = null;
    Object.keys(fields || {}).forEach(function (field) {
      showFieldError(form, field, fields[field]);
      if (!firstInvalid && form.elements[field]) {
        firstInvalid = form.elements[field];
      }
    });
    if (firstInvalid && typeof firstInvalid.focus === "function") {
      firstInvalid.focus();
    }
  }

  function collectPayload(form) {
    var payload = {
      name: form.elements.name.value.trim(),
      email: form.elements.email.value.trim(),
      message: form.elements.message.value.trim(),
      website: form.elements.website.value,
      form_name: FORM_NAME,
      landing_page: storageGet("landing_page") || window.location.href,
      referrer: storageGet("referrer") || document.referrer || "",
      "cf-turnstile-response": getTurnstileToken(form)
    };

    ["organization", "phone", "interest"].forEach(function (field) {
      var value = form.elements[field] ? form.elements[field].value.trim() : "";
      if (value) {
        payload[field] = value;
      }
    });

    UTM_KEYS.forEach(function (key) {
      var value = storageGet(key);
      if (value) {
        payload[key] = value;
      }
    });

    if (isTestMode()) {
      payload.is_test = true;
    }

    return payload;
  }

  function handleErrorResponse(form, statusEl, status, data) {
    var errorCode = data && data.error;
    var message = (data && data.message) || "";

    if (status === 422 && data && data.fields) {
      showFieldErrors(form, data.fields);
      setStatus(
        statusEl,
        "error",
        message || "Please check the highlighted fields."
      );
      return;
    }

    if (status === 403) {
      if (errorCode === "turnstile_missing" || errorCode === "turnstile_failed") {
        setStatus(
          statusEl,
          "error",
          (message || "Please complete the spam check and try again.") +
            fallbackHint()
        );
        return;
      }
      setStatus(
        statusEl,
        "error",
        (message || "This form could not be submitted from this page.") +
          fallbackHint()
      );
      return;
    }

    if (status === 429) {
      setStatus(
        statusEl,
        "error",
        (message || "Too many submissions. Please wait a few minutes and try again.") +
          fallbackHint()
      );
      return;
    }

    if (status === 413 || status === 415 || status === 400) {
      setStatus(
        statusEl,
        "error",
        (message || "The form could not be submitted.") + fallbackHint()
      );
      return;
    }

    setStatus(
      statusEl,
      "error",
      (message || "Something went wrong while sending your inquiry.") +
        fallbackHint()
    );
  }

  function initForm() {
    var form = document.getElementById("lead-form");
    var statusEl = document.getElementById("lead-form-status");
    var submitBtn = document.getElementById("lead-form-submit");
    var testBanner = document.getElementById("lead-form-test-banner");

    if (!form || !statusEl || !submitBtn) {
      return;
    }

    if (testBanner && isTestMode()) {
      testBanner.hidden = false;
    }

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      clearFieldErrors(form);
      clearStatus(statusEl);

      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }

      var payload = collectPayload(form);

      if (countLinks(payload.message) > 2) {
        showFieldError(form, "message", "too_many_links");
        setStatus(statusEl, "error", "Please include at most 2 links in your message.");
        return;
      }

      if (!payload["cf-turnstile-response"]) {
        setStatus(
          statusEl,
          "error",
          "Please complete the spam check and try again." + fallbackHint()
        );
        return;
      }

      submitBtn.disabled = true;
      submitBtn.setAttribute("aria-busy", "true");
      submitBtn.textContent = "Sending…";

      fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(payload)
      })
        .then(function (response) {
          return response
            .json()
            .catch(function () {
              return {};
            })
            .then(function (data) {
              return { status: response.status, data: data };
            });
        })
        .then(function (result) {
          if (result.status === 200 && result.data && result.data.ok) {
            form.reset();
            setStatus(
              statusEl,
              "success",
              result.data.message ||
                "Thanks — we received your inquiry and will respond within 1 business day."
            );
            statusEl.focus();
            return;
          }
          handleErrorResponse(form, statusEl, result.status, result.data);
        })
        .catch(function () {
          setStatus(
            statusEl,
            "error",
            "We could not send your inquiry. Check your connection and try again." +
              fallbackHint()
          );
        })
        .finally(function () {
          resetTurnstile();
          submitBtn.disabled = false;
          submitBtn.removeAttribute("aria-busy");
          submitBtn.textContent = "Send inquiry";
        });
    });
  }

  persistAttribution();

  var yearEl = document.getElementById("year");
  if (yearEl) {
    yearEl.textContent = String(new Date().getFullYear());
  }

  function scrollToCurrentHash() {
    if (!window.location.hash) {
      return;
    }
    var target = document.querySelector(window.location.hash);
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView();
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initForm);
  } else {
    initForm();
  }

  window.addEventListener("load", scrollToCurrentHash);
})();
