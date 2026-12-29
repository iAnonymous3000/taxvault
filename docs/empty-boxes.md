# Boxes that stay empty

An empty box on a tax form is a claim that nothing belongs in it. This list has every box on the 30 IRS forms that TaxVault never fills, and what keeps that claim honest.

`tests/unit/boxes.test.mjs` compares the list with the official PDFs. It fails when a box is neither filled by one of the test returns nor listed here, so a new box on a new edition cannot slip by.

The last column starts with one of these:

- **Stops**: something the person marks or enters ends the return, and no packet can be made. A capital letter after the colon means the entry on the list "What TaxVault cannot prepare", which everyone has to go through.
- **Says so**: the app tells the person on the page where it matters.
- **Left out**: allowed, but it can cost the person money. The About page names it.
- **Not asked**: a rare tax that no question looks for. The About page says so.
- **Not used**: reserved, printed by the IRS, meant for someone else, or empty because of an answer TaxVault does ask for.

Boxes go by their line on the form. The few without a line go by their field name in the PDF. "To" covers everything in between, in the order of the PDF.

## Form 1040

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `f1_01` to `f1_03` | A tax year other than the calendar year | Stops: Something else |
| `c1_1` | Late elections under section 301.9100-2 | Stops: Something else |
| `c1_2` `f1_04` | Combat zone | Stops: Less common pay |
| `f1_05` to `f1_07` | The date the filer died | Stops: A return for a trust |
| `c1_4` to `f1_13` | Words that an IRS notice asks for, such as the name of a disaster | Not used |
| `1c` | Tips not reported to the employer | Stops: Less common pay; box 8 of Form W-2 |
| `1d` | Medicaid waiver payments | Stops: Less common pay |
| `1f` | Adoption benefits | Stops: Adoption costs; code T on Form W-2 |
| `1g` | Wages from Form 8919 | Stops: Less common pay |
| `1i` | Combat pay counted for the earned income credit | Stops: Less common pay |
| `c1_35` `c1_36` `c1_46` `f1_71` `c2_9` | A child's interest and dividends on a parent's return (Form 8814) | Left out. The child can file |
| `c1_39` `f1_64` | IRA money moved into an HSA | Stops: Money from a less common account |
| `c1_41` | Health premiums of retired public safety officers | Left out. The Retirement page mentions it |
| `c1_42` `f1_67` | A code word beside line 5b | Not used |
| `c1_43` | Lump-sum election for Social Security | Left out. The Social Security page mentions it |
| `c2_4` | Dual-status alien | Stops: the questions about which return you file |
| `c2_10` | Lump-sum tax on Form 4972 | Stops: distribution code A on Form 1099-R |
| `c2_11` `f2_08` | Other tax on line 16, such as an education credit paid back | Stops: Something left over from an earlier year |
| `24b` | Tax on farmland sales from Form 1062 | Stops: Farm income; Sale of a home or other real estate |
| `f2_25` | The number of a former spouse who shared estimated payments | Stops: Something else |
| `c2_12` | Clergy filing Schedule SE | Stops: Pay as a member of the clergy |
| `30` | Refundable adoption credit | Stops: Adoption costs |
| `c2_14` | A refund split between accounts (Form 8888) | Left out. The refund goes to one account |
| `38` | Penalty for paying too little during the year | Says so. The IRS figures it when the line is blank |
| `c2_16` `f2_42` to `f2_44` | Someone the IRS may talk to about the return | Not used. "No" is checked |
| `f2_51` to `f2_56` | Paid preparer | Not used |

## Schedule 1

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `2a` `f1_06` `19a` to `f2_11` | Alimony under an agreement from before 2019 | Stops: Alimony |
| `c1_1` to `4` | Sales of business property, casualty gains | Stops: the equipment question of each business; A loss from a disaster or theft |
| `5` | Rentals, royalties, Schedule K-1 | Stops: Rent; A Schedule K-1 |
| `6` | Farm income | Stops: Farm income |
| `8a` | Net operating loss | Stops: Something left over from an earlier year |
| `8c` | Canceled debt | Stops: A debt that was canceled or forgiven |
| `8d` `24j` | Income earned abroad | Stops: Work outside the United States |
| `8e` `23` | Long-term care policies, Archer and Medicare Advantage MSAs | Stops: Money from a less common account |
| `8k` | Stock options not on a Form W-2 | Stops: Incentive stock options |
| `8l` `24b` | Renting out things that are not real estate | Stops: Rent |
| `8m` `24c` | Olympic and Paralympic prize money | Stops: Less common pay |
| `8n` `8o` | Income of a foreign corporation you control | Stops: Money from, or put into, a foreign trust, or a share of 10% or more |
| `8p` | Business losses over the yearly limit | Stops: the size of the loss |
| `8q` | ABLE accounts | Stops: Money from a less common account |
| `8s` | Medicaid waiver payments | Stops: Less common pay |
| `8t` | Nonqualified deferred pay | Stops: Less common pay |
| `8u` | Pay for work in prison | Stops: Less common pay |
| `12` | Travel of reservists, costs of performing artists and fee-basis officials | Left out |
| `c2_1` `14` | Moving costs of the armed forces and intelligence staff | Left out |
| `22` | Reserved | Not used |
| `24d` to `24i` `f2_27` `24z` | Reforestation, some plan contributions, legal fees for discrimination and whistleblower cases | Left out |
| `24k` | Excess deductions of an estate or trust | Stops: A Schedule K-1 |

## Schedule 1-A

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `2a` to `2e` | Income left out under Form 2555 or 4563, or earned in Puerto Rico | Stops: Work outside the United States; Something else |
| `6a` to `7` | Tips reported on Forms 1099 | Left out. The Self-employment page mentions it |
| `18a` to `19` | Overtime reported on Forms 1099 | Left out. The Self-employment page mentions it |
| `c3_1[1]` `c3_2[1]` `c3_3[1]` `c3_4[1]` | "No" for a used car or one assembled abroad | Not used. Such a car is left off the form |

## Schedule 2

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `1b` to `1f` `10` | Vehicle and energy credits to give back | Stops: A credit for solar power; Something left over from an earlier year |
| `f1_09` `1y` | Other additions to tax | Not asked |
| `c1_3` to `f1_14` | Freedom from self-employment tax, by religion or by an agreement with another country | Left out. Clergy pay stops |
| `7` `8` | Interest on installment sales | Stops: A less common investment |
| `9` `f1_24` `13a` `13g` | Credits and deductions of earlier years to give back | Stops: Something left over from an earlier year |
| `12` | Foreign earnings taxed in 2017 (section 965) | Stops: Money from, or put into, a foreign trust, or a share of 10% or more |
| `13b` | Federal mortgage subsidy, when a home is sold | Stops: Sale of a home |
| `13d` | An HSA kept for too short a time | Says so on the Health savings account page |
| `13e` `13f` | Archer and Medicare Advantage MSAs | Stops: Money from a less common account |
| `13h` `13i` | Deferred pay that breaks the rules | Stops: Less common pay; code Z on Form W-2 |
| `13j` | Plan money that owners took beyond the plan's rules | Not asked |
| `13k` | Golden parachute | Stops: code K on Form W-2 |
| `13l` | Trust income saved up from earlier years | Stops: A Schedule K-1; Money from, or put into, a foreign trust |
| `13m` `13n` `f2_04` `13z` | Insider stock, look-back interest and other rare taxes | Not asked |
| `13o` | Tax on the nonresident part of a dual-status year | Stops: the questions about which return you file |
| `16a` to `16c` | Social Security tax on unreported tips and wages | Stops: Less common pay; box 8 of Form W-2 |
| `17a` | Taxes for a household employee | Stops: Wages you paid a nanny |
| `17c` | Tax the employer could not collect | Stops: codes A, B, M and N on Form W-2 |
| `18` | Too much put into an account, or too little taken out | Says so. The excess has to come out first, and people of 73 or older are told about their minimum |
| `19a` to `19c` | Interest on foreign funds | Stops: the question about funds outside the United States |

## Schedule 3

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `5a` `6f` `6i` `6j` `6m` | Clean energy and vehicle credits | Stops: A credit for solar power |
| `5b` `6e` | Reserved | Not used |
| `6a` | Credits for a business (Form 3800) | Stops: A tax credit for a business |
| `6k` `f2_22` `6z` | Other rare credits | Left out |
| `6b` `6h` | Credits left from an earlier year | Stops: Something left over from an earlier year |
| `6c` | Adoption credit | Stops: Adoption costs |
| `6d` | Credit for the elderly or disabled | Left out |
| `6g` | Mortgage interest credit for people with a certificate | Left out |
| `6l` | Partnership adjustments | Stops: A Schedule K-1 |
| `7` | Total of lines 6a to 6z | Not used. All of them are empty |
| `12` | Fuel tax credit | Left out |
| `13a` | Tax paid by a fund (Form 2439) | Stops: A less common investment |
| `13b` | Income paid back that was taxed earlier | Stops: Something left over from an earlier year |
| `13c` to `13z` | Energy payments, section 965, farmland sales and rare payments | Stops: A credit for solar power; A tax credit for a business; Farm income; Sale of a home or other real estate |
| `14` | Total of lines 13a to 13z | Not used. All of them are empty |

## Schedule 3-A

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `4` | Only for Form 1040-SS | Not used |

## Schedule A

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `f1_12` `6` | Foreign income tax deducted instead of credited | Left out |
| `Line8_ReadOrder.c1_2` | A mortgage that was not all used for the home | Stops: the mortgage question |
| `f1_17` | Name and number of the person who sold you the home | Says so. You write it by hand |
| `9` | Interest on money borrowed to invest | Left out |
| `13` | Reserved | Not used |
| `16` `17b` to `17d` | Disaster and theft losses | Stops: A loss from a disaster or theft |
| `IfYou_ReadOrder.c1_2` | Gambling as a business | Not used. Winnings go on Schedule 1 |
| `17e` to `17g` `17i` to `17k` | Estate tax on inherited income, bond premium, pension cost never recovered, work costs of disabled people, more educator costs | Left out |
| `17h` | More than $3,000 paid back | Stops: Something left over from an earlier year |

## Schedule B

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `3` | Savings bond interest used for college (Form 8815) | Left out |
| `8_yes` | Foreign trust | Stops: Money from, or put into, a foreign trust |

## Schedule C

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `c1_1[1]` to `f1_12` | Accrual or another accounting method | Stops: the question about when you count income |
| `c1_6` | Statutory employee | Stops: box 13 of Form W-2 |
| `4` `c2_1` to `42` | Goods for sale | Stops: the question about goods |
| `6` | Other business income | Not used. All of it goes on line 1 |
| `12` | Depletion | Left out |
| `13` | Depreciation | Stops: the equipment question of each business |
| `14` `19` | Benefits and pensions for employees | Not used. They go with the other costs |
| `27a` | Energy-efficient commercial buildings (Form 7205) | Stops: A tax credit for a business |
| `c1_7[1]` | Money in the business that is not at risk | Stops: the question that comes up with a loss |

## Schedule D

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `c1_1` | Sale of an investment in an opportunity fund | Stops: An investment in a qualified opportunity fund |
| `1ag` `8ag` | Shaded by the IRS | Not used |
| `4` `11` | Installment sales, casualties, Form 6781 contracts, exchanges | Stops: A less common investment; A loss from a disaster or theft |
| `5` `12` | Gains from a Schedule K-1 | Stops: A Schedule K-1 |

## Form 8949

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `p1.2f` `p2.2f` | Shaded by the IRS | Not used |

## Schedule SE

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `c1_1` `5a` `5b` | Clergy and church employees | Stops: Pay as a member of the clergy |
| `1a` `1b` | Farm income | Stops: Farm income |
| `4b` `f2_1` to `17` | Optional methods, which raise the tax to earn Social Security credits | Left out |
| `f1_13` | The yearly wage limit | Not used. The IRS prints it |
| `8b` `8c` | Unreported tips and wages | Stops: Less common pay |

## Form 2441

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `c1_4` `c1_5` `c1_6` | A provider who was your household employee | Stops: the question about each provider; Wages you paid a nanny |
| `13` `14` | Money carried over in a dependent care account | Says so |
| `c2_1[1]` `24` | Care benefits from your own business | Says so |

## Form 5329

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `f1_3` to `f1_10` | Address and amended form, when it is sent by itself | Not used |
| `5` to `8` | Money from 529 plans and ABLE accounts | Stops: Money from a less common account |
| `9` to `51` | Too much put into an IRA, HSA or similar account | Says so. The excess has to come out first |
| `52a` to `59` | Too little taken out of a retirement account | Says so to everyone who is 73 or took money from an inherited account |
| `60` to `63` | Automatic contributions of an employer | Not used |
| `f3_16` to `f3_21` | Paid preparer | Not used |

## Form 6251

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `2c` to `2f` `2h` to `3` | Stock options, depreciation, partnerships and other differences | Stops: Incentive stock options; A Schedule K-1; the equipment question of each business; Something left over from an earlier year |

## Schedule EIC

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `4b.0_no` `4b.1_no` `4b.2_no` | A child who does not qualify | Not used. The child is left off the schedule |

## Schedule 8812

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `2a` to `2d` | Income left out under Form 2555 or 4563, or earned in Puerto Rico | Stops: Work outside the United States; Something else |
| `12_no` `19_no` | Income too high or too low for the credit | Not used. That part is not needed then |
| `15` | Reserved | Not used |
| `18b` | Combat pay | Stops: Less common pay |

## Form 8889

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `4` | Archer MSA | Stops: Money from a less common account |
| `10` `19` | IRA money moved into the HSA | Stops: Money from a less common account |
| `18` `20` `21` | An HSA kept for too short a time after the last-month rule | Says so |

## Form 8880

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `f2_1` to `f2_3` | A worksheet on the instruction page | Not used. That page is not sent |

## Form 8995

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `7` | A loss from a publicly traded partnership in an earlier year | Stops: A Schedule K-1; Something left over from an earlier year |
| `Checkbox8pt` | Small business trusts | Not used |

## Form 8959

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `2` `3` | Unreported tips and wages | Stops: Less common pay |
| `8` to `11` `23` | Railroad pay | Stops: Less common pay |

## Form 8960

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `c1_1` to `c1_3` | Choices for a nonresident spouse and for foreign companies | Stops: the choice about a nonresident spouse; Money from, or put into, a foreign trust, or a share of 10% or more |
| `5b` `5c` `7` `10` | Rentals, partnerships and passive businesses | Stops: Rent; A Schedule K-1; the question about taking part in the business |
| `6` | Foreign companies | Stops: Money from, or put into, a foreign trust, or a share of 10% or more |
| `9a` to `9d` `11` | State tax and costs of investments | Left out. The app says so when the tax applies |
| `18a` to `21` | Estates and trusts | Not used |

## Form 8962

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `c1_1` | Separate returns after abuse or abandonment | Says so. The credit is refused otherwise |
| `c1_2` `c1_2[1]` | Alaska and Hawaii | Stops: the question about each policy |
| `c1_4` `f2_1` to `c2_1[1]` | A policy shared with another household | Stops: the question about each policy |
| `28` `29` | Reserved | Not used |
| `f2_29` to `f2_36` | Another calculation for the year of a marriage | Left out |

## Form 1040-NR

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `f1_01` to `f1_03` | A tax year other than the calendar year | Stops: Something else |
| `c1_1` | Late elections under section 301.9100-2 | Stops: Something else |
| `c1_2` `f1_04` | Combat zone | Stops: Less common pay |
| `c1_3` `f1_05` to `f1_10` | Someone who died | Stops: A return for a trust |
| `c1_4` to `f1_13` | Words that an IRS notice asks for | Not used |
| `fs_survivor` `f1_25` | Surviving spouse | Stops: filing status |
| `c1_5[3]` `c1_5[4]` `13c` | Estates and trusts | Stops: A return for a trust |
| `c1_8` to `c1_16[1]` `19` `28` | Dependents and their credits | Stops: any dependent |
| `1c` to `1g` | Unreported tips, waiver payments, care and adoption benefits | Stops: Less common pay; any such entry |
| `1i` `1j` `6` `27` | Reserved | Not used |
| `2a` to `c1_18` `7a` to `f1_67` | Investment income of a U.S. business | Not used. Investment income goes on Schedule NEC |
| `4a` to `f1_64` | Retirement income | Stops: any Form 1099-R |
| `c2_1` to `f2_09` | Taxes from Forms 8814 and 4972, and other special taxes | Stops: any Form 1099-R; Something left over from an earlier year |
| `17` | Alternative minimum tax | Not used. It is filled when it applies, which takes deductions this return does not allow |
| `23c` | Shipping and air transport companies | Not used |
| `24b` | Tax on farmland sales | Stops: Farm income; Sale of a home or other real estate |
| `25c` `25e` `25f` | Tax withheld from partnerships and real estate sales | Stops: A Schedule K-1; Sale of a home or other real estate |
| `29` | Tax paid with Form 1040-C when leaving the country | Stops: Something else |
| `30` | Refundable adoption credit | Stops: Adoption costs |
| `c2_5` | A refund split between accounts | Left out. The refund goes to one account |
| `f2_45` | Another address abroad for a refund check | Left out |
| `38` | Penalty for paying too little during the year | Says so. The IRS figures it when the line is blank |
| `c2_7` `f2_49` to `f2_51` | Someone the IRS may talk to about the return | Not used. "No" is checked |
| `f2_56` to `f2_61` | Paid preparer | Not used |

## Schedule A (Form 1040-NR)

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `4` | A line the draft form keeps and the instructions do not use | Not used |
| `7` `8b` to `8d` | Disaster and theft losses | Stops: A loss from a disaster or theft |
| `8a` `c1_1` | Gambling losses | Stops: gambling winnings on this return |
| `8e` to `8z` | Rare deductions | Left out |

## Schedule NEC

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `f1_4` `f1_9` `f1_34` `f1_69` `f1_88` `f1_93` `f1_98` | A second column for other rates | Stops: two such rates |
| `1b` to `f1_14` | Dividends of foreign companies | Not used. They are not taxed |
| `1c` to `f1_19` | Payments that stand in for dividends | Not asked |
| `2a` to `f1_29` | Interest from mortgages and foreign companies | Not used. All taxed interest goes on line 2c |
| `3` to `f1_54` | Royalties and rent | Stops: Rent |
| `7` to `f1_64` | Pensions and Social Security | Stops: any Form 1099-R or SSA-1099 |
| `9.a` `9.b` `9.d` | Gains at a treaty rate | Stops: the question about a treaty for gains |
| `f1_70` to `f1_82` | Gambling | Stops: gambling winnings on this return |
| `12.a` `12.b` `12.d` | Other income at a treaty rate | Left out. The rate here is 30% |

## Schedule OI

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `c1_5` `c1_5[1]` | Commuters from Canada and Mexico | Stops: Less common pay |
| `J_yes` `c1_8` `c1_8[1]` | Trusts | Stops: A return for a trust |
| `K2_yes` | Another way to split pay of $250,000 or more between countries | Says so when pay is that high |
| `L3_yes` | A treaty claim approved by both governments | Says so with every treaty claim |
| `c1_13` | Rental property treated as a business, chosen for the first time | Stops: Rent |

## Form 8843

| Box | What goes there | What TaxVault does |
| --- | --- | --- |
| `f1_1` to `f1_3` | A tax year other than the calendar year | Stops: Something else |
| `8_yes` `12_yes` | Too many years for the exemption | Not used. The form is not needed then |
| `14` | Steps toward a green card | Says so. You write it by hand |
| `f2_1` to `f2_8` | Athletes, and people kept here by an illness | Says so on the first page |
