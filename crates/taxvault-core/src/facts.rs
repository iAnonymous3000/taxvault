//! Everything a person can tell TaxVault. Field names match the JSON the web app saves.

use crate::{Amt, DateYmd};
use rust_decimal::Decimal;
use serde::{Deserialize, Deserializer, Serialize};

macro_rules! model {
    ($(#[$meta:meta])* pub struct $name:ident { $($(#[$fm:meta])* pub $field:ident : $ty:ty,)* }) => {
        $(#[$meta])*
        #[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
        #[serde(default, deny_unknown_fields)]
        pub struct $name { $($(#[$fm])* pub $field: $ty,)* }
    };
}

macro_rules! choice {
    ($(#[$meta:meta])* pub enum $name:ident { $($(#[$vm:meta])* $variant:ident,)* }) => {
        $(#[$meta])*
        #[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(rename_all = "snake_case")]
        pub enum $name { #[default] #[serde(rename = "")] Unanswered, $($(#[$vm])* $variant,)* }
    };
}

choice! {
    /// A question the person must answer. `Unanswered` is never treated as "no".
    pub enum YesNo { Yes, No, }
}

impl YesNo {
    pub fn yes(self) -> bool {
        self == YesNo::Yes
    }
    pub fn no(self) -> bool {
        self == YesNo::No
    }
    pub fn unanswered(self) -> bool {
        self == YesNo::Unanswered
    }
}

choice! {
    /// Whether a business opened in 2026. `No` is one that was open before, and `NotYet` one that was not open by the end of the year.
    pub enum StartedThisYear { Yes, No, NotYet, }
}

/// Reads an answer that was a box to tick in returns saved earlier. The tick is dropped, so the question comes up.
fn once_a_tick<'de, D: Deserializer<'de>>(deserializer: D) -> Result<StartedThisYear, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Saved {
        Answer(StartedThisYear),
        #[allow(dead_code)]
        Tick(bool),
    }
    Ok(match Saved::deserialize(deserializer)? {
        Saved::Answer(answer) => answer,
        Saved::Tick(_) => StartedThisYear::Unanswered,
    })
}

choice! {
    pub enum FilingStatus { Single, MarriedJoint, MarriedSeparate, HeadOfHousehold, SurvivingSpouse, }
}

impl FilingStatus {
    pub fn label(self) -> &'static str {
        match self {
            Self::Unanswered => "Not chosen",
            Self::Single => "Single",
            Self::MarriedJoint => "Married filing jointly",
            Self::MarriedSeparate => "Married filing separately",
            Self::HeadOfHousehold => "Head of household",
            Self::SurvivingSpouse => "Qualifying surviving spouse",
        }
    }
}

choice! {
    pub enum Owner { You, Spouse, }
}

impl Owner {
    pub fn is_spouse(self) -> bool {
        self == Owner::Spouse
    }
}

choice! {
    /// What kind of taxpayer number the person has. Several credits need a Social Security
    /// number that was issued as valid for work.
    pub enum NumberKind {
        SsnWork,
        SsnNoWork,
        Itin,
        None,
        /// A dependent who was born and died in the year. The word "Died" stands for the number.
        Died,
    }
}

model! {
    pub struct Return {
        pub tax_year: u16,
        pub situations: Situations,
        pub documents: Vec<Document>,
        pub residency: Residency,
        pub filing: Filing,
        pub you: Person,
        pub spouse: Person,
        pub dependents: Vec<Dependent>,
        pub screening: Screening,
        pub w2: Vec<W2>,
        pub interest: Vec<Interest>,
        pub dividends: Vec<Dividend>,
        pub sales: Vec<Sale>,
        pub carryover: Carryover,
        pub digital_income: Vec<DigitalIncome>,
        pub digital_asset_answer: YesNo,
        /// Amounts on Forms 1099-K for personal things sold at a loss, or sent by mistake.
        pub personal_1099k: Amt,
        /// A long-term sale was of gold, coins, art or a fund that holds metal, taxed at up to 28%.
        pub collectibles_sold: YesNo,
        /// Bought the same or nearly the same investment within 30 days of a sale at a loss, in any
        /// account of the person, the spouse or an IRA.
        pub wash_sales: YesNo,
        pub businesses: Vec<Business>,
        pub government_payments: Vec<GovernmentPayment>,
        pub social_security: Vec<SocialSecurity>,
        pub retirement: Vec<Retirement>,
        pub ira_gifts: IraGifts,
        pub other_income: Vec<OtherIncome>,
        pub form_1042s: Vec<Form1042S>,
        pub nonresident: NonresidentIncome,
        pub adjustments: Adjustments,
        pub hsa: Vec<Hsa>,
        pub car_loans: Vec<CarLoan>,
        pub itemized: Itemized,
        pub care: DependentCare,
        pub education: Vec<Education>,
        pub marketplace: Vec<Marketplace>,
        pub payments: Payments,
        pub california: California,
        pub choices: Choices,
    }
}

model! {
    /// What happened during the year. Shapes the interview, and is checked against the
    /// entries at the end so that nothing the person mentioned is forgotten.
    pub struct Situations {
        pub answered: bool,
        pub job: bool,
        pub business: bool,
        pub interest: bool,
        pub dividends: bool,
        pub sales: bool,
        pub digital_income: bool,
        pub government: bool,
        pub benefits: bool,
        pub retirement: bool,
        pub other_income: bool,
        pub form_1042s: bool,
        pub hsa: bool,
        pub adjustments: bool,
        pub car_loan: bool,
        pub itemized: bool,
        pub care: bool,
        pub education: bool,
        pub marketplace: bool,
        pub payments: bool,
    }
}

choice! {
    pub enum DocumentState { Waiting, Received, NotComing, }
}

model! {
    /// A tax form the person expects, so a missing one is noticed before filing.
    pub struct Document {
        pub form: String,
        pub from: String,
        pub state: DocumentState,
    }
}

choice! {
    pub enum ImmigrationGroup {
        /// U.S. citizen or U.S. national.
        Citizen,
        /// Lawful permanent resident at any time in the tax year.
        GreenCard,
        /// Anyone else.
        Visa,
    }
}

choice! {
    /// Groups whose days in the United States may not count toward the presence test.
    pub enum ExemptGroup {
        /// F, J, M or Q student, including post-completion practical training.
        Student,
        /// J or Q teacher or trainee, including research scholars.
        Teacher,
        /// Husband, wife or child of one of them, on a visa that depends on theirs.
        Family,
        /// A or G visa: embassy and international organization staff, and their families.
        Official,
        /// No exempt days.
        None,
    }
}

model! {
    /// Facts that decide between Form 1040 and Form 1040-NR.
    pub struct Residency {
        pub group: ImmigrationGroup,
        /// Held a green card, or was a citizen, on every day of the tax year.
        pub all_year: YesNo,
        pub exempt_group: ExemptGroup,
        /// Calendar years before the tax year with any day as an exempt student, teacher or trainee.
        pub exempt_years_before: Option<u8>,
        /// For teachers and trainees: how many of the 6 preceding calendar years were exempt.
        pub exempt_years_in_last_six: Option<u8>,
        /// Held the exempt status for every day of the tax year spent in the United States.
        pub exempt_all_year: YesNo,
        /// Days in the tax year that were NOT covered by the exempt status.
        pub nonexempt_days: Option<u16>,
        /// Kept to the rules of that status, such as its limits on work. Without that the days count.
        pub followed_rules: YesNo,
        /// Days physically present, including partial days.
        pub days_current: Option<u16>,
        pub days_prior1: Option<u16>,
        pub days_prior2: Option<u16>,
        /// How many of the days in the prior years were exempt, so that they do not count.
        pub prior1_exempt: ExemptDays,
        pub prior2_exempt: ExemptDays,
        /// When only some were: the days that do count.
        pub prior1_counted: Option<u16>,
        pub prior2_counted: Option<u16>,
        /// First day in the United States during the tax year.
        pub first_day: String,
        /// Was a U.S. resident for tax purposes on any day of the prior year.
        pub resident_last_year: YesNo,
        /// Left the United States for good during the tax year.
        pub moved_away: YesNo,
        /// On a joint return: the spouse was a citizen or resident for tax purposes all year.
        pub spouse_resident: YesNo,
        /// Both spouses choose to treat the nonresident one as a resident all year, or an earlier
        /// choice still does it.
        pub spouse_election: YesNo,
        pub election_history: ElectionHistory,
        pub took_green_card_steps: YesNo,
        pub citizenship: String,
        pub tax_residence: String,
        pub visa_type: String,
        /// Student or business apprentice eligible for Article 21(2) of the U.S.-India treaty.
        pub india_article_21: YesNo,
        /// Citizen, national or "qualified alien" on the day the return is filed.
        pub public_benefit_eligible: YesNo,
        /// Citizen, national or alien authorized to work on the day the return is filed.
        pub work_authorized: YesNo,
        pub spouse_work_authorized: YesNo,
    }
}

choice! {
    pub enum ExemptDays { All, Part, None, }
}

choice! {
    /// Where the choice to treat a nonresident spouse as a resident comes from.
    pub enum ElectionHistory {
        /// Made for this year, which takes a joint return.
        First,
        /// Made for an earlier year and still in effect.
        Applies,
        /// Made for an earlier year and ended. Neither spouse can make it again.
        Ended,
    }
}

choice! {
    /// For someone who was not married on December 31.
    pub enum MarriedDuringYear {
        No,
        /// Divorced, or legally separated by a court.
        Ended,
        /// The spouse died during the year.
        Widowed,
    }
}

choice! {
    /// Where someone who files as head of household stood on December 31.
    pub enum HohMarriage { Unmarried, LivedApart, NonresidentSpouse, Together, }
}

model! {
    pub struct Filing {
        pub status: FilingStatus,
        /// Separate returns.
        pub lived_apart_all_year: YesNo,
        pub lived_apart_last_six_months: YesNo,
        pub hoh_marriage: HohMarriage,
        pub married_during_year: MarriedDuringYear,
        pub spouse_itemizes: YesNo,
        /// Head of household: paid more than half the cost of keeping up the home.
        pub paid_over_half_of_home: YesNo,
        /// The same for the home of a parent who lived elsewhere all year.
        pub paid_for_parents_home: YesNo,
        /// Main home in the United States for more than half the year.
        pub us_home_over_half: YesNo,
        /// Year the spouse died, for qualifying surviving spouse.
        pub spouse_death_year: Option<u16>,
        /// No other marriage from the death to the end of the year, and a joint return was possible
        /// for the year of the death.
        pub unmarried_since_death: YesNo,
        /// Joint return with a spouse who died in the tax year, or later but before filing.
        pub spouse_died: bool,
        pub spouse_death_date: String,
        /// Joint return: one household on December 31, or on the day the spouse died.
        pub together_at_year_end: YesNo,
        /// Married during the year without a joint return: lived in a community property state.
        pub community_state: YesNo,
        /// In such a state: the income is only this person's own, by agreement or a special rule.
        pub community_split: YesNo,
        /// Under 24: earned more than half of own support, or neither parent was alive.
        pub kiddie_exempt: YesNo,
        /// Could be the qualifying child of a relative who has to file.
        pub lived_with_relative: YesNo,
        pub presidential_fund_you: bool,
        pub presidential_fund_spouse: bool,
    }
}

impl Filing {
    fn is_head(&self, marriage: HohMarriage) -> bool {
        self.status == FilingStatus::HeadOfHousehold && self.hoh_marriage == marriage
    }

    /// Still married, and apart from the spouse since the end of June.
    pub fn separated(&self) -> bool {
        let six_months = self.lived_apart_last_six_months.yes();
        self.is_head(HohMarriage::LivedApart)
            || self.is_head(HohMarriage::NonresidentSpouse) && six_months
            || self.status == FilingStatus::MarriedSeparate && (self.lived_apart_all_year.yes() || six_months)
    }

    /// Someone whose spouse was a nonresident can be head of household. For most other rules they
    /// are still married, unless they also lived apart.
    pub fn head_with_nonresident_spouse(&self) -> bool {
        self.is_head(HohMarriage::NonresidentSpouse)
    }

    /// Not married on December 31, so the question about an earlier part of the year comes up.
    pub fn unmarried(&self) -> bool {
        self.status == FilingStatus::Single || self.is_head(HohMarriage::Unmarried)
    }

    /// Married for all or part of the year, without a joint return.
    pub fn married_without_joint_return(&self) -> bool {
        self.status == FilingStatus::MarriedSeparate
            || self.is_head(HohMarriage::LivedApart)
            || self.head_with_nonresident_spouse()
            || self.unmarried() && self.married_during_year == MarriedDuringYear::Ended
    }
}

model! {
    pub struct Person {
        pub first_name: String,
        pub last_name: String,
        pub date_of_birth: String,
        pub blind: bool,
        pub claimed_as_dependent: YesNo,
        /// That person really does claim them. Some credits are lost only then.
        pub claimed_by_other: YesNo,
        /// During some part of 5 months of the tax year.
        pub full_time_student: YesNo,
        pub number_kind: NumberKind,
    }
}

impl Person {
    pub fn dob(&self) -> Option<DateYmd> {
        DateYmd::parse(&self.date_of_birth)
    }
    pub fn name(&self) -> String {
        format!("{} {}", self.first_name.trim(), self.last_name.trim()).trim().to_string()
    }
    pub fn has_work_ssn(&self) -> bool {
        self.number_kind == NumberKind::SsnWork
    }
}

choice! {
    pub enum Relationship {
        Son,
        Daughter,
        /// An own child, without saying which. Returns saved earlier have only this answer, and the same goes for
        /// `Sibling`, `StepSibling` and `NieceNephew`.
        Child,
        Stepchild,
        FosterChild,
        Brother,
        Sister,
        Sibling,
        Stepbrother,
        Stepsister,
        StepSibling,
        Grandchild,
        Niece,
        Nephew,
        NieceNephew,
        Parent,
        Grandparent,
        OtherRelative,
        NotRelated,
    }
}

impl Relationship {
    /// An own child, also an adopted one. No rule depends on which word it is.
    pub fn son_or_daughter(self) -> bool {
        matches!(self, Self::Son | Self::Daughter | Self::Child)
    }

    /// The relationships that can make someone a "qualifying child".
    pub fn child_type(self) -> bool {
        self.son_or_daughter()
            || matches!(
                self,
                Self::Stepchild
                    | Self::FosterChild
                    | Self::Brother
                    | Self::Sister
                    | Self::Sibling
                    | Self::Stepbrother
                    | Self::Stepsister
                    | Self::StepSibling
                    | Self::Grandchild
                    | Self::Niece
                    | Self::Nephew
                    | Self::NieceNephew
            )
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Unanswered => "",
            Self::Son => "Son",
            Self::Daughter => "Daughter",
            Self::Child => "Child",
            Self::Stepchild => "Stepchild",
            Self::FosterChild => "Foster child",
            Self::Brother => "Brother",
            Self::Sister => "Sister",
            Self::Sibling => "Sibling",
            Self::Stepbrother => "Stepbrother",
            Self::Stepsister => "Stepsister",
            Self::StepSibling => "Stepsibling",
            Self::Grandchild => "Grandchild",
            Self::Niece => "Niece",
            Self::Nephew => "Nephew",
            Self::NieceNephew => "Niece/nephew",
            Self::Parent => "Parent",
            Self::Grandparent => "Grandparent",
            // An aunt, uncle, stepparent or in-law. Cousins count as not related.
            Self::OtherRelative => "Relative",
            Self::NotRelated => "None",
        }
    }
}

choice! {
    /// Whether another person could claim the same dependent.
    pub enum OtherClaim {
        Nobody,
        /// Someone could, and leaves it to this return.
        Agreed,
        /// The other parent claims the child, with a Form 8332 signed by this one.
        Released,
        /// The other parent signed Form 8332, so that this one claims the child.
        Received,
        Open,
    }
}

choice! {
    /// How much of the time since birth a child born during the year lived with you.
    pub enum SinceBirth { Whole, Most, Less, }
}

model! {
    pub struct Dependent {
        pub first_name: String,
        pub last_name: String,
        pub date_of_birth: String,
        pub relationship: Relationship,
        pub months_lived_with_you: Option<u8>,
        /// Asked instead of the months when the child was born during the year.
        pub since_birth: SinceBirth,
        /// All of those months were in the United States.
        pub lived_in_us: YesNo,
        /// How many of them were, if not all.
        pub months_in_us: Option<u8>,
        pub citizen_or_resident: YesNo,
        pub number_kind: NumberKind,
        pub full_time_student: YesNo,
        pub disabled: bool,
        /// The test for care costs of someone over 12, which is not about being able to work.
        pub unable_to_self_care: YesNo,
        /// Paid more than half of their own support.
        pub self_supporting: YesNo,
        /// Gross income at or above the qualifying relative limit.
        pub income_over_limit: YesNo,
        /// You paid more than half of this person's support.
        pub you_supported: YesNo,
        pub files_joint_return: YesNo,
        pub other_claim: OtherClaim,
    }
}

impl Dependent {
    pub fn dob(&self) -> Option<DateYmd> {
        DateYmd::parse(&self.date_of_birth)
    }
    pub fn name(&self) -> String {
        format!("{} {}", self.first_name.trim(), self.last_name.trim()).trim().to_string()
    }
}

model! {
    /// Situations TaxVault does not prepare. Each `true` stops the return, so the person
    /// finds out at the start and not after an hour of typing.
    pub struct Screening {
        pub answered: bool,
        pub rental: bool,
        pub k1: bool,
        pub farm: bool,
        /// A business is a patron of a specified agricultural or horticultural cooperative (Form 1099-PATR, boxes 7 and 13).
        pub farm_cooperative: bool,
        pub home_sale: bool,
        pub stock_options: bool,
        pub alimony: bool,
        pub foreign_income: bool,
        pub household_employee: bool,
        pub clergy: bool,
        pub trust_or_estate: bool,
        pub casualty: bool,
        pub adoption: bool,
        pub energy_or_vehicle_credit: bool,
        /// A credit on Form 3800, or the deduction for an energy-efficient commercial building (Form 7205).
        pub business_credit: bool,
        pub registered_domestic_partner: bool,
        /// Got money from a foreign trust, set one up or put money in one (Form 3520).
        pub foreign_trust: bool,
        /// Held or sold an investment in a qualified opportunity fund. The gain is due for 2026.
        pub opportunity_fund: bool,
        pub canceled_debt: bool,
        /// Each of these stands for a short list on the screen.
        pub unusual_investment: bool,
        pub unusual_pay: bool,
        pub unusual_account: bool,
        pub earlier_year: bool,
        pub other_complex: bool,
        /// Had authority over a financial account outside the United States.
        pub foreign_account: YesNo,
        pub foreign_account_over_10k: YesNo,
        pub foreign_account_countries: String,
        /// Funds based abroad over the Form 8621 limit, or any of them sold or paid out.
        pub foreign_funds: YesNo,
        /// Foreign accounts and investments above the Form 8938 starting thresholds.
        pub foreign_assets_over_8938: YesNo,
    }
}

model! {
    pub struct W2 {
        pub owner: Owner,
        pub employer: String,
        pub ein: String,
        pub box1: Amt,
        pub box2: Amt,
        pub box3: Amt,
        pub box4: Amt,
        pub box5: Amt,
        pub box6: Amt,
        pub box7: Amt,
        pub box8: Amt,
        pub box10: Amt,
        pub box12: Vec<Box12>,
        pub statutory: bool,
        pub retirement_plan: bool,
        pub states: Vec<W2State>,
        /// California SDI/VPDI shown in box 14.
        pub ca_sdi: Amt,
        /// This job was authorized by an F, J, M or Q status (campus job, CPT, OPT, STEM OPT).
        pub student_job: bool,
    }
}

impl W2 {
    pub fn code(&self, code: &str) -> Decimal {
        self.box12.iter().filter(|entry| entry.code.trim().eq_ignore_ascii_case(code)).map(|entry| entry.amount.v()).sum()
    }
}

model! {
    pub struct Box12 {
        pub code: String,
        pub amount: Amt,
    }
}

model! {
    pub struct W2State {
        pub state: String,
        pub wages: Amt,
        pub withheld: Amt,
        pub local_withheld: Amt,
    }
}

model! {
    pub struct Interest {
        pub payer: String,
        /// Box 1.
        pub taxable: Amt,
        /// Box 2.
        pub early_withdrawal_penalty: Amt,
        /// Box 3.
        pub us_obligations: Amt,
        /// Box 4.
        pub federal_withheld: Amt,
        /// Box 6.
        pub foreign_tax: Amt,
        /// Box 8.
        pub tax_exempt: Amt,
        /// Box 9.
        pub private_activity: Amt,
        /// Part of box 8 that came from California bonds.
        pub tax_exempt_california: Amt,
        /// Nonresident filers: where the interest came from decides whether it is taxed.
        pub nonresident_kind: NonresidentInterest,
    }
}

choice! {
    pub enum NonresidentInterest {
        /// Banks, credit unions, savings and insurance accounts. Not taxed.
        Deposit,
        /// Treasury securities and other registered bonds, usually "portfolio interest". Not taxed.
        Bond,
        /// Private loans, tax refunds and anything else.
        Other,
    }
}

model! {
    pub struct Dividend {
        pub payer: String,
        /// Box 1a.
        pub ordinary: Amt,
        /// Box 1b.
        pub qualified: Amt,
        /// Box 2a.
        pub capital_gain: Amt,
        /// Box 2b.
        pub section_1250: Amt,
        /// Box 2c.
        pub section_1202: Amt,
        /// Box 2d.
        pub collectibles: Amt,
        /// Box 4.
        pub federal_withheld: Amt,
        /// Box 5.
        pub section_199a: Amt,
        /// Box 7.
        pub foreign_tax: Amt,
        /// Box 12.
        pub tax_exempt: Amt,
        /// Box 13.
        pub private_activity: Amt,
        /// Part of box 12 that came from California bonds.
        pub tax_exempt_california: Amt,
        /// Part of box 1a that came from U.S. Treasury interest, from the fund's statement.
        pub us_obligations: Amt,
        /// At the end of every quarter at least half of the fund was in U.S. Treasury and California
        /// bonds. Only then does California leave the two parts above untaxed.
        pub california_half: YesNo,
        /// Nonresident filers: part of box 1a that they are not taxed on, from companies outside
        /// the United States or as interest-related dividends of a U.S. fund.
        pub exempt_nonresident: Amt,
    }
}

choice! {
    pub enum AssetKind { Security, Digital, }
}

choice! {
    /// What the broker told the IRS about a sale.
    pub enum Reporting {
        /// Form 1099-B or 1099-DA that says basis was reported to the IRS.
        BasisReported,
        /// Form 1099-B or 1099-DA without basis reported to the IRS.
        BasisNotReported,
        /// No Form 1099-B or 1099-DA.
        NotReported,
    }
}

choice! {
    pub enum Term { Short, Long, }
}

model! {
    /// One sale, or one broker total when `summary` is true.
    pub struct Sale {
        pub description: String,
        pub kind: AssetKind,
        pub reporting: Reporting,
        /// `YYYY-MM-DD`, or "various" with `term` filled in.
        pub acquired: String,
        pub sold: String,
        pub term: Term,
        pub proceeds: Amt,
        /// Blank means unknown. TaxVault stops and asks; it never assumes zero.
        pub basis: Amt,
        /// Adjustment codes for column (f), such as W for a wash sale.
        pub adjustment_code: String,
        #[serde(deserialize_with = "crate::amount::signed")]
        pub adjustment: Amt,
        pub federal_withheld: Amt,
        /// A broker total for basis-reported sales with no adjustments (Schedule D 1a or 8a).
        pub summary: bool,
        /// The gains inside such a total, before its losses. They count for the duty to file.
        pub gains_only: Amt,
    }
}

model! {
    pub struct Carryover {
        /// Investment losses left over from last year. A yes needs an amount.
        pub had_losses: YesNo,
        pub short_term: Amt,
        pub long_term: Amt,
    }
}

choice! {
    pub enum DigitalIncomeKind { Staking, Mining, Airdrop, Reward, Interest, Other, }
}

model! {
    /// Digital assets received as ordinary income outside a job or business.
    pub struct DigitalIncome {
        pub description: String,
        pub kind: DigitalIncomeKind,
        /// Dollar value on the day each unit was received.
        pub amount: Amt,
        /// Form 1099-MISC, box 4.
        pub federal_withheld: Amt,
    }
}

model! {
    pub struct Business {
        pub owner: Owner,
        pub activity: String,
        /// Six-digit principal business code from the Schedule C instructions.
        pub code: String,
        pub name: String,
        /// Employer identification number, if the business has one.
        pub ein: String,
        /// Business address, only when it is not the home address.
        pub street: String,
        pub apartment: String,
        pub city: String,
        pub state: String,
        pub zip: String,
        /// Started, taken over or opened again in 2026.
        #[serde(deserialize_with = "once_a_tick")]
        pub started_this_year: StartedThisYear,
        /// Spent before it opened, in earlier years too. Counts only when it opened in 2026.
        pub startup_costs: Amt,
        /// Counts income when paid and expenses when paid.
        pub cash_method: YesNo,
        pub materially_participated: YesNo,
        pub all_at_risk: YesNo,
        pub made_1099_payments: YesNo,
        pub filed_1099s: YesNo,
        pub receipts: Vec<Receipt>,
        pub returns: Amt,
        pub has_inventory: YesNo,
        pub buys_equipment: YesNo,
        pub advertising: Amt,
        pub commissions: Amt,
        pub contract_labor: Amt,
        pub insurance: Amt,
        /// Lines 16a to 16c: a mortgage from a bank, a car loan, and everything else.
        pub mortgage_interest: Amt,
        pub vehicle_interest: Amt,
        pub interest: Amt,
        pub legal: Amt,
        pub office: Amt,
        pub rent_equipment: Amt,
        pub rent_property: Amt,
        pub repairs: Amt,
        pub supplies: Amt,
        pub taxes: Amt,
        pub travel: Amt,
        /// Full cost of business meals; half is deductible.
        pub meals: Amt,
        pub utilities: Amt,
        pub wages: Amt,
        /// Equipment up to $2,500 an item, deducted at once.
        pub small_equipment: Amt,
        pub other: Vec<NamedAmount>,
        pub vehicle: Vehicle,
        pub home_office: HomeOffice,
        /// Specified service or not, only matters above the QBI income threshold.
        pub qbi_loss_carryover: Amt,
        /// Premiums for yourself and your family.
        pub health_premiums: Amt,
        /// Those premiums were for a Marketplace plan.
        pub health_is_marketplace: YesNo,
        pub sep_contribution: Amt,
    }
}

model! {
    pub struct Receipt {
        pub payer: String,
        /// "1099-NEC", "1099-K", "1099-MISC" or "none".
        pub form: String,
        pub amount: Amt,
        pub federal_withheld: Amt,
        /// Paid in digital assets, valued in dollars when received.
        pub digital: bool,
    }
}

model! {
    pub struct NamedAmount {
        pub description: String,
        pub amount: Amt,
    }
}

model! {
    pub struct Vehicle {
        pub business_miles_first_half: Amt,
        pub business_miles_second_half: Amt,
        pub commuting_miles: Amt,
        pub other_miles: Amt,
        pub parking_tolls: Amt,
        pub in_service: String,
        pub available_off_duty: YesNo,
        pub another_vehicle: YesNo,
        pub evidence: YesNo,
        pub written_evidence: YesNo,
    }
}

model! {
    pub struct HomeOffice {
        pub office_sqft: Amt,
        pub home_sqft: Amt,
        pub months: Option<u8>,
        pub regular_and_exclusive: YesNo,
        /// The main place of work, the only office for the paperwork, or where clients come.
        pub principal_place: YesNo,
    }
}

choice! {
    /// What last year's federal return did with the state income tax that came back.
    pub enum StateTaxDeducted {
        /// Not deducted.
        No,
        /// Itemized on Form 1040.
        Yes,
        /// Deducted on Form 1040-NR, which has no standard deduction to compare it with.
        Nonresident,
        /// The same, but the limit on that deduction left part of the tax out.
        NonresidentLimited,
    }
}

model! {
    /// Form 1099-G.
    pub struct GovernmentPayment {
        pub payer: String,
        /// Box 1.
        pub unemployment: Amt,
        /// Box 2.
        pub state_refund: Amt,
        /// Taxable part of box 2, needed only if last year's Form 1040 itemized, or if last year's
        /// Form 1040-NR could not deduct all of the tax.
        pub state_refund_taxable: Amt,
        /// Box 4.
        pub federal_withheld: Amt,
        /// Box 10 paid family leave.
        pub family_leave: Amt,
        pub deducted_last_year: StateTaxDeducted,
        /// Paid by California EDD, so California does not tax it.
        pub from_california: YesNo,
        pub repaid: Amt,
    }
}

model! {
    pub struct SocialSecurity {
        /// Box 5.
        #[serde(deserialize_with = "crate::amount::signed")]
        pub net_benefits: Amt,
        /// Box 6.
        pub federal_withheld: Amt,
        /// Part of box 5 that was for earlier years.
        pub lump_sum_for_prior_years: Amt,
    }
}

model! {
    /// Form 1099-R.
    pub struct Retirement {
        pub owner: Owner,
        pub payer: String,
        /// Box 1.
        pub gross: Amt,
        /// Box 2a.
        pub taxable: Amt,
        /// Box 2b, "taxable amount not determined".
        pub taxable_not_determined: bool,
        /// Box 4.
        pub federal_withheld: Amt,
        /// Box 7 codes.
        pub codes: String,
        /// IRA/SEP/SIMPLE box.
        pub is_ira: YesNo,
        pub state: String,
        pub state_withheld: Amt,
        /// Had after-tax money in any traditional IRA (Form 8606).
        pub has_basis: YesNo,
        /// Part of the distribution that qualifies for an exception to the 10% tax.
        pub penalty_exception: Amt,
        /// Two-digit exception number from the Form 5329 instructions.
        pub penalty_exception_code: String,
        /// Part you put into another plan or IRA yourself within 60 days.
        pub rolled_over: Amt,
        /// Part an IRA paid straight to a charity after its owner was 70 and a half.
        pub to_charity: Amt,
        /// Any of an IRA withdrawal went into a Roth IRA, which needs Form 8606.
        pub to_roth: YesNo,
        /// Disability pension: the owner had reached the plan's minimum retirement age.
        pub past_minimum_age: YesNo,
    }
}

model! {
    /// Section 408(d)(8)(A): IRA contributions deducted for the year of turning 70 and a half or a
    /// later one, up to last year, without the part that already made an earlier gift taxable.
    pub struct IraGifts {
        pub deducted_you: Amt,
        pub deducted_spouse: Amt,
    }
}

choice! {
    pub enum OtherIncomeKind {
        Prize,
        JuryDuty,
        Gambling,
        Hobby,
        Scholarship,
        AlaskaFund,
        /// Pay for work in someone's home without a Form W-2, line 1b.
        Household,
        /// Strike or lockout pay from a union, line 1h.
        Strike,
        Other,
    }
}

model! {
    pub struct OtherIncome {
        /// Asked only for pay, which counts as one person's earnings.
        pub owner: Owner,
        pub kind: OtherIncomeKind,
        pub description: String,
        pub amount: Amt,
        pub federal_withheld: Amt,
        /// Jury pay handed to an employer who kept paying the salary, Schedule 1 line 24a.
        pub given_to_employer: Amt,
        /// California Lottery winnings are not taxed by California.
        pub california_lottery: bool,
    }
}

model! {
    /// Form 1042-S, for U.S. income of someone the payer treats as a nonresident.
    pub struct Form1042S {
        pub payer: String,
        /// Box 1, two digits.
        pub income_code: String,
        /// Box 2.
        pub income: Amt,
        /// Box 3a, two digits.
        pub exemption_code: String,
        /// Box 10.
        pub withheld: Amt,
        /// For income code 37: with earlier payouts, more came back than the shares cost.
        pub over_basis: YesNo,
    }
}

model! {
    /// Items that only matter on Form 1040-NR, except for the treaty benefits.
    pub struct NonresidentIncome {
        /// Claims that a treaty exempts pay or a scholarship.
        pub treaty_claim: YesNo,
        pub treaty: Vec<TreatyClaim>,
        /// Tax rate the treaty allows on portfolio dividends, as a whole percent.
        pub dividend_rate: Option<u8>,
        /// Treaty rate on interest that is taxed, in percent.
        pub interest_rate: Option<u8>,
        /// Worked for a W-2 employer on days outside the United States.
        pub worked_abroad: YesNo,
        /// Pay for those days, by the share of workdays.
        pub pay_abroad: Amt,
        /// Main place of work was in the United States.
        pub us_tax_home: YesNo,
        /// Claims that a treaty exempts the investment gains. TaxVault cannot prepare that.
        pub gains_treaty: YesNo,
        pub ever_applied_green_card: YesNo,
        pub ever_citizen: YesNo,
        pub ever_green_card: YesNo,
        pub changed_status: YesNo,
        pub status_change_note: String,
        pub trips: Vec<Trip>,
        pub filed_before: YesNo,
        pub last_return: String,
        pub school: String,
        pub school_contact: String,
        pub visa_history: Vec<String>,
        pub passport_country: String,
        /// Most recent entry into the United States, and the visa used for it when the status has
        /// changed since then.
        pub entry_date: String,
        pub entry_visa: String,
        /// Chose in an earlier year to have income from U.S. real estate taxed like business income
        /// (section 871(d)), and never ended that choice.
        pub property_election: bool,
    }
}

choice! {
    /// Where else the exempt income was entered, so that it is not taxed there.
    pub enum TreatyPlace { W2, Form1042s, OtherIncome, Business, Nowhere, }
}

model! {
    pub struct TreatyClaim {
        /// Only asked on a joint return.
        pub owner: Owner,
        pub country: String,
        pub article: String,
        pub months_claimed_before: Option<u16>,
        pub amount: Amt,
        pub entered: TreatyPlace,
        /// The same income was taxed in a foreign country.
        pub taxed_abroad: YesNo,
        /// A state taxes the same income, so part of the state tax belongs to exempt income.
        pub taxed_by_state: YesNo,
    }
}

model! {
    pub struct Trip {
        pub entered: String,
        pub left: String,
    }
}

model! {
    pub struct Adjustments {
        pub student_loan_interest: Amt,
        pub student_loan_confirmed: YesNo,
        /// Not owed to a relative or a retirement plan at work.
        pub student_loan_unrelated: YesNo,
        pub educator_you: Amt,
        pub educator_spouse: Amt,
        pub ira_you: Amt,
        pub ira_spouse: Amt,
        pub roth_you: Amt,
        pub roth_spouse: Amt,
        /// Saver's credit: put into the person's own ABLE account.
        pub able_you: Amt,
        pub able_spouse: Amt,
        /// Saver's credit: voluntary after-tax money for a plan at work, which no box of Form W-2 has.
        pub after_tax_you: Amt,
        pub after_tax_spouse: Amt,
        /// Separate return: the spouse had a retirement plan at work.
        pub spouse_covered: YesNo,
        /// The taxable scholarship supported graduate or postdoctoral study.
        pub graduate_stipend: YesNo,
        /// Took money out of a retirement or ABLE account in the savers credit look-back window.
        /// On a joint return, both people together.
        pub recent_distributions: Amt,
        /// The two of you filed together for every year in which some of it came out.
        pub withdrawn_on_joint_returns: YesNo,
        /// Otherwise, what each one took in a year without a joint return.
        pub withdrawn_apart_you: Amt,
        pub withdrawn_apart_spouse: Amt,
    }
}

choice! {
    pub enum HsaCoverage {
        SelfOnly,
        Family,
        /// One and then the other.
        Changed,
    }
}

choice! {
    /// The plan on December 1, which can stand for the whole year.
    pub enum HsaDecember { SelfOnly, Family, NoPlan, }
}

model! {
    pub struct Hsa {
        pub owner: Owner,
        pub coverage: HsaCoverage,
        /// Months eligible on the first day of the month.
        pub months_eligible: Option<u8>,
        /// How many of them had family coverage, when it changed during the year.
        pub months_family: Option<u8>,
        pub december_coverage: HsaDecember,
        /// Contributions you made yourself, not through payroll.
        pub your_contributions: Amt,
        pub distributions: Amt,
        pub rolled_over: Amt,
        pub qualified_expenses: Amt,
        /// The rest was taken out after the 65th birthday or after becoming disabled.
        pub penalty_free: YesNo,
        /// How much of the rest was, if not all.
        pub penalty_free_part: Amt,
        pub other_spouse_has_hsa: YesNo,
    }
}

model! {
    pub struct CarLoan {
        pub vin: String,
        pub interest: Amt,
        /// Part of it already deducted on Schedule C.
        pub deducted_in_business: Amt,
        pub new_vehicle: YesNo,
        pub us_assembled: YesNo,
        pub personal_use: YesNo,
        /// Loan taken out after December 31, 2024.
        pub loan_after_2024: YesNo,
        /// Not from a relative, or a company or trust that the family controls (section 267(b)).
        pub lender_unrelated: YesNo,
    }
}

model! {
    pub struct Itemized {
        pub medical: Amt,
        /// State or local income tax paid during the year other than withholding and
        /// the estimated payments entered elsewhere (for example a balance due).
        pub other_state_income_tax: Amt,
        /// Used in place of income tax when it is larger.
        pub sales_tax: Amt,
        pub real_estate_tax: Amt,
        pub personal_property_tax: Amt,
        pub mortgage_interest: Amt,
        pub mortgage_not_on_1098: Amt,
        /// Form 1098, box 6.
        pub points: Amt,
        pub points_not_on_1098: Amt,
        pub mortgage_insurance: Amt,
        /// Interest without a Form 1098 went to the seller, or is on someone else's Form 1098.
        pub mortgage_other_person: YesNo,
        /// Mortgage debt is within the federal limit and was used for the home.
        pub mortgage_within_limit: YesNo,
        pub cash_gifts: Amt,
        /// Cash gifts that went to a donor-advised fund, a supporting organization or a private
        /// foundation. They count only for people who itemize (section 170(p)).
        pub gifts_to_dafs: Amt,
        pub noncash_gifts: Amt,
        pub gift_carryover: Amt,
        pub gambling_losses: Amt,
        /// Unreimbursed job costs, deductible only for California.
        pub ca_job_expenses: Amt,
    }
}

model! {
    pub struct DependentCare {
        pub providers: Vec<CareProvider>,
        pub people: Vec<CarePerson>,
        /// Months you were a full-time student or disabled, for deemed income.
        pub your_student_months: Option<u8>,
        pub spouse_student_months: Option<u8>,
        /// Study only counts with five months of it in the year. Fewer months have to be a disability.
        pub your_disability: YesNo,
        pub spouse_disability: YesNo,
        /// Those of them with earnings below the amount that such a month counts for.
        pub your_low_months: Option<u8>,
        pub spouse_low_months: Option<u8>,
        /// Months counted in both of the numbers above.
        pub both_student_months: Option<u8>,
        /// Earned during the months with low earnings. The rest of the year counts in full.
        pub your_student_earnings: Amt,
        pub spouse_student_earnings: Amt,
        /// On a separate return the spouse's earnings still limit an employer's care benefits.
        pub spouse_earned: Amt,
        pub paid_last_year_expenses: YesNo,
    }
}

model! {
    pub struct CareProvider {
        pub name: String,
        pub address: String,
        pub city: String,
        pub state: String,
        pub zip: String,
        pub household_employee: YesNo,
        /// The spouse, the child's parent, a dependent, or an own child under 19. Or a center that
        /// breaks the rules it falls under.
        pub related: YesNo,
        pub amount: Amt,
    }
}

model! {
    pub struct CarePerson {
        /// Index into `dependents`, or blank for a disabled spouse.
        pub dependent: Option<usize>,
        pub expenses: Amt,
    }
}

choice! {
    pub enum StudentWho { You, Spouse, Dependent, }
}

model! {
    pub struct Education {
        pub who: StudentWho,
        pub dependent: Option<usize>,
        pub school: String,
        pub school_ein: String,
        pub school_address: String,
        pub got_1098t: YesNo,
        /// Got a 2025 Form 1098-T from the same school with box 7 checked.
        pub got_1098t_last_year_box7: YesNo,
        /// Tuition and required fees paid, minus tax-free scholarships and refunds.
        pub qualified_expenses: Amt,
        /// Books and equipment, which only the American Opportunity Credit counts.
        pub books: Amt,
        pub aotc_claimed_four_years: YesNo,
        pub at_least_half_time: YesNo,
        pub finished_four_years: YesNo,
        pub felony: YesNo,
    }
}

model! {
    /// Form 1095-A, one entry per policy, twelve monthly amounts per column.
    pub struct Marketplace {
        pub policy: String,
        pub premiums: Vec<Amt>,
        pub benchmark: Vec<Amt>,
        pub advance: Vec<Amt>,
        /// Shared with someone outside this return.
        pub shared: YesNo,
        /// Lived in Alaska or Hawaii, which use their own poverty lines.
        pub alaska_or_hawaii: YesNo,
    }
}

model! {
    pub struct Payments {
        pub estimated: Vec<DatedAmount>,
        pub prior_overpayment: Amt,
        pub extension: Amt,
        /// Total tax on last year's return, for the penalty safe harbor.
        pub prior_year_tax: Amt,
        #[serde(deserialize_with = "crate::amount::signed")]
        pub prior_year_agi: Amt,
        /// Last year's return was a joint one, with the same spouse if this one is joint too.
        pub joint_last_year: YesNo,
        pub apply_to_next_year: Amt,
        pub household_dependents_income: Amt,
    }
}

model! {
    pub struct DatedAmount {
        pub date: String,
        pub amount: Amt,
    }
}

choice! {
    pub enum CaliforniaStatus { FullYear, PartYear, Nonresident, None, }
}

impl CaliforniaStatus {
    /// There is a California return.
    pub fn files(self) -> bool {
        matches!(self, Self::FullYear | Self::PartYear | Self::Nonresident)
    }
    pub fn resident(self) -> bool {
        matches!(self, Self::FullYear | Self::PartYear)
    }
}

model! {
    pub struct California {
        pub status: CaliforniaStatus,
        pub resident_from: String,
        pub resident_to: String,
        pub other_state: String,
        /// Joint returns: the spouse has the same status there, with the same dates.
        pub spouse_same: YesNo,
        /// Without a California return: customers in California used the services of the business.
        pub customers_there: YesNo,
        /// Other states where you lived, worked or had tax withheld.
        pub estimated: Vec<DatedAmount>,
        pub prior_overpayment: Amt,
        pub extension: Amt,
        /// Paid rent for at least half the year on a main home in California.
        pub renter: YesNo,
        pub renter_months: Option<u8>,
        /// The rented home paid no property tax, such as a college dormitory.
        pub renter_exempt_home: YesNo,
        pub health_coverage_all_year: YesNo,
        pub use_tax: Amt,
        /// Bought something without paying California sales tax. A yes needs an amount.
        pub bought_without_tax: YesNo,
        /// Amounts received while a California resident, or from California sources.
        pub part_wages: Amt,
        pub part_interest: Amt,
        pub part_dividends: Amt,
        #[serde(deserialize_with = "crate::amount::signed")]
        pub part_business: Amt,
        #[serde(deserialize_with = "crate::amount::signed")]
        pub part_gains: Amt,
        pub part_retirement: Amt,
        pub part_other: Amt,
        /// `part_wages` is right although Forms W-2 show another amount for California.
        pub part_wages_differ: YesNo,
        /// Form W-2, box 12, code W, which is not in the wages.
        pub part_hsa: Amt,
        /// The part of `part_retirement` that came out early without an exception.
        pub part_early: Amt,
        /// Without the IRA deduction, which has a rule of its own.
        pub part_adjustments: Amt,
        /// Income from outside the United States that Form 1040-NR leaves out, with pay for work abroad.
        pub foreign_income: Amt,
        /// Tax withheld on Forms 592-B and 593, which has a line of its own.
        pub withheld_592b: Amt,
        /// Tax withheld on papers other than those and Forms W-2 and 1099-R.
        pub other_withheld: Amt,
        /// Interest, dividends and gains earned inside an HSA, which California taxes.
        pub hsa_earnings: Amt,
    }
}

choice! {
    pub enum DeductionChoice { Best, Standard, Itemize, }
}

model! {
    pub struct Choices {
        pub deduction: DeductionChoice,
        pub skip_eic: bool,
        /// Person answered "no" to receiving a federal public benefit.
        pub decline_public_benefit: bool,
        pub skip_foreign_tax_credit: bool,
        /// All foreign income was interest and dividends on Forms 1099 or like papers.
        pub foreign_income_on_forms: YesNo,
        /// The IRS denied one of the family or college credits in an earlier year (Form 8862).
        pub credit_denied: YesNo,
        /// The person has checked the list and confirms that nothing is missing.
        pub income_complete: bool,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_document_loads_as_an_unanswered_return() {
        let parsed: Return = serde_json::from_str("{\"tax_year\":2026}").unwrap();
        assert_eq!(parsed.filing.status, FilingStatus::Unanswered);
        assert!(parsed.digital_asset_answer.unanswered());
    }

    #[test]
    fn unknown_fields_are_refused_so_nothing_is_silently_dropped() {
        assert!(serde_json::from_str::<Return>("{\"tax_yeer\":2026}").is_err());
        assert!(serde_json::from_str::<Return>("{\"w2\":[{\"ssn\":\"1\"}]}").is_err());
    }

    #[test]
    fn round_trips() {
        let mut original = Return { tax_year: 2026, ..Return::default() };
        original.filing.status = FilingStatus::MarriedJoint;
        original.w2.push(W2 { box1: Amt::from(100), ..W2::default() });
        let text = serde_json::to_string(&original).unwrap();
        assert_eq!(serde_json::from_str::<Return>(&text).unwrap(), original);
    }
}
