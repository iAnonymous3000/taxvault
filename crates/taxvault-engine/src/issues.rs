//! Findings about a return, from "this cannot be prepared here" to "you may be missing a
//! credit". The engine never fills a gap with an assumption; it raises one of these.

use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Level {
    /// TaxVault does not support this. The numbers would be wrong, so there is no packet.
    Unsupported,
    /// Something is missing or contradicts itself.
    Fix,
    /// The result rests on a judgment the person has to check.
    Review,
    /// Money may be left on the table.
    Opportunity,
    /// Worth knowing.
    Note,
}

#[derive(Clone, Debug, Serialize)]
pub struct Issue {
    pub level: Level,
    /// Stable code, for tests and for remembering that a review item was checked.
    pub code: String,
    /// Screen that holds the answer.
    pub section: String,
    pub title: String,
    pub detail: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub action: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub source: String,
}

#[derive(Debug, Default)]
pub struct Issues(pub Vec<Issue>);

impl Issues {
    #[allow(clippy::too_many_arguments)]
    fn push(&mut self, level: Level, code: &str, section: &str, title: String, detail: String, action: &str, source: &str) {
        if self.0.iter().any(|issue| issue.code == code && issue.title == title) {
            return;
        }
        self.0.push(Issue {
            level,
            code: code.into(),
            section: section.into(),
            title,
            detail,
            action: action.into(),
            source: source.into(),
        });
    }

    pub fn unsupported(&mut self, code: &str, section: &str, title: impl Into<String>, detail: impl Into<String>, action: &str) {
        self.push(Level::Unsupported, code, section, title.into(), detail.into(), action, "");
    }

    pub fn fix(&mut self, code: &str, section: &str, title: impl Into<String>, detail: impl Into<String>) {
        self.push(Level::Fix, code, section, title.into(), detail.into(), "", "");
    }

    pub fn review(&mut self, code: &str, section: &str, title: impl Into<String>, detail: impl Into<String>, source: &str) {
        self.push(Level::Review, code, section, title.into(), detail.into(), "", source);
    }

    pub fn opportunity(&mut self, code: &str, section: &str, title: impl Into<String>, detail: impl Into<String>, source: &str) {
        self.push(Level::Opportunity, code, section, title.into(), detail.into(), "", source);
    }

    pub fn note(&mut self, code: &str, section: &str, title: impl Into<String>, detail: impl Into<String>, source: &str) {
        self.push(Level::Note, code, section, title.into(), detail.into(), "", source);
    }

    pub fn has(&self, level: Level) -> bool {
        self.0.iter().any(|issue| issue.level == level)
    }

    pub fn sorted(mut self) -> Vec<Issue> {
        self.0.sort_by_key(|issue| issue.level);
        self.0
    }
}
