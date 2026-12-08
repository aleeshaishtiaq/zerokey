# Model results — training data v11 (live models in use)

The risk engine scores live sessions with the **v11** models (uploaded to the
API from `data/processed/models/api/v11`). This page gives the v11 results
first; the earlier v9 run (UB dataset, one-class vs binary comparison, BERT)
follows below and is unchanged.

## 1. Data v11

Live data of three members (L01 Areeba, L02 Aleesha, L03 Azka), export of
6 Dec 2026 (`telemetry_live_2026-12-06_final.csv`), windows from 28 Nov on,
v2 features required. Report: `data/processed/training/data_quality_report.json`.

| Split rule | Member |
|---|---|
| Train / calibration = sessions before the test start, 75% / 25% inside each session (time order); test = every window from **1 Dec 12:00 (PKT)** on | L01 |
| Same, but test from **3 Dec 00:00** | L02 |
| Inside each session (time order): 60% train / 20% calibration / 20% test | L03 |

| Modality | L01 train / cal / test | L02 | L03 | All |
|---|---|---|---|---|
| Keyboard | 570 / 187 / 277 | 692 / 224 / 270 | 479 / 153 / 144 | 1,741 / 564 / 691 |
| Mouse | 549 / 175 / 201 | 747 / 242 / 171 | 346 / 74 / 140 | 1,642 / 491 / 512 |

Changes since v9: three more days of data (L02 gets a new-day test from
3 Dec; L03, who had too few windows for a later test day, is split inside
each session), and the final choice is a Random Forest for both modalities
(see section 3).

Note for the team: the options that set a test start per member and the
in-session split for one member are not yet in `develop`
(`prepare_training_windows.py` there has only `--live-test-from` for all
members), so the exact command for v11 can be written here once that code is
merged.

## 2. Final models v11 (1-minute decisions)

| Modality | Model | Features | Cal EER | **Test EER** | AUC | FAR / FRR at t_eer | FAR / FRR at t_far5 | Test coverage |
|---|---|---|---|---|---|---|---|---|
| Keyboard | Random Forest (300 trees) | all15 | 0.221 | **0.061** | 0.980 | 0.12 / 0.04 | 0.04 / 0.15 | 100% of minutes with typing |
| Mouse (≥ 3 strokes) | Random Forest (300 trees) | mouse15 | 0.160 | **0.241** | 0.816 | 0.17 / 0.30 | 0.06 / 0.40 | 58% of minutes |

Means over the three members (`data/processed/models/final/v11/live/summary_*.json`).
Scoring time: about 44 ms per window on a laptop CPU.

Commands (repo root), after the v11 training windows are prepared:

```
python -m src.training.run_grid --source live --modality keyboard --models ocsvm iforest autoencoder rf mlp
python -m src.training.run_grid --source live --modality mouse --models ocsvm iforest autoencoder rf mlp --min-strokes 0 2 3
python -m src.training.finalize --source live --modality keyboard --feature-set all15 --model rf --data-version v11 --output-root data/processed/models/final/v11
python -m src.training.finalize --source live --modality mouse --feature-set mouse15 --model rf --min-strokes 3 --data-version v11 --output-root data/processed/models/final/v11
python -m src.risk.forest_export --models data/processed/models/final/v11/live --output data/processed/models/api/v11
python -m src.risk.upload_models --models data/processed/models/api/v11
```

Grids: `data/processed/models/grid/v11/` (gitignored).

## 3. Model comparison v11 (time split, 1-minute decisions, best by calibration)

### Live keyboard

| Features | Model | Train EER | Cal EER | Test EER | Unseen | AUC | FRR at FAR 5% |
|---|---|---|---|---|---|---|---|
| abs10 | MLP classifier | 0.158 | 0.220 | 0.090 | 0.145 | 0.950 | 0.30 |
| **all15** | **Random Forest** | 0.094 | 0.221 | **0.061** | 0.068 | 0.980 | 0.15 |
| abs10 | Isolation Forest | 0.212 | 0.221 | 0.205 | - | 0.858 | 0.36 |
| all15 | MLP classifier | 0.156 | 0.224 | 0.084 | 0.101 | 0.965 | 0.25 |
| all21 | Random Forest | 0.109 | 0.230 | 0.051 | 0.062 | 0.986 | 0.14 |
| abs10_v2 | One-Class SVM | 0.197 | 0.239 | 0.225 | - | 0.824 | 0.51 |
| abs10 | One-Class SVM | 0.217 | 0.243 | 0.240 | - | 0.809 | 0.55 |

### Live mouse

| Features | Min strokes | Model | Train EER | Cal EER | Test EER | Unseen | AUC | FRR at FAR 5% |
|---|---|---|---|---|---|---|---|---|
| mouse15 | 3 | MLP classifier | 0.118 | 0.146 | 0.205 | 0.288 | 0.842 | 0.40 |
| **mouse15** | **3** | **Random Forest** | 0.016 | 0.160 | **0.241** | 0.314 | 0.816 | 0.40 |
| mouse15 | 2 | Random Forest | 0.019 | 0.171 | 0.230 | 0.295 | 0.813 | 0.46 |
| mouse27 | 3 | Random Forest | 0.010 | 0.201 | 0.260 | 0.364 | 0.782 | 0.45 |
| mouse5 | 3 | Random Forest | 0.041 | 0.182 | 0.391 | 0.498 | 0.628 | 0.66 |

**Why Random Forest although MLP is level or slightly lower on
calibration:** the API runs on Vercel, where scikit-learn does not fit, so
the risk engine scores exported Random Forests in plain Python
(`src/risk/forest_export.py`, `forest_scorer.py`). On keyboard the two are
level on calibration (0.220 vs 0.221) and Random Forest is clearly better on
test; on mouse MLP is 0.014 lower on calibration, a gap within the noise of
three users. One-class models stay clearly behind, as in v9.

Random split (70/15/15, supervisor's request), v11: keyboard Random Forest
all15 test EER 0.101 (Isolation Forest abs10 0.222); mouse Random Forest
mouse15 ≥ 3 strokes 0.100.

## 4. Per member (v11 final models)

| Member | Modality | Train windows | Cal EER | Test EER | AUC | FAR / FRR at t_eer | Trained against |
|---|---|---|---|---|---|---|---|
| L01 | keyboard | 570 | 0.200 | 0.015 | 0.991 | 0.00 / 0.06 | L03 |
| L01 | mouse | 391 | 0.100 | 0.100 | 0.971 | 0.02 / 0.17 | L03 |
| L02 | keyboard | 692 | 0.407 | 0.115 | 0.963 | 0.30 / 0.02 | L01 |
| L02 | mouse | 527 | 0.079 | 0.087 | 0.970 | 0.12 / 0.01 | L01 |
| L03 | keyboard | 479 | 0.055 | 0.052 | 0.986 | 0.07 / 0.04 | L02 |
| L03 | mouse | 138 | 0.301 | 0.536 | 0.509 | 0.37 / 0.71 | L02 |

(Mouse train windows are those with at least 3 strokes. "Trained against" =
the member whose windows were the negatives; the third member is the unseen
impostor.) L03's mouse model is still weak (138 windows, test EER 0.54),
but its calibration EER (0.30) is under the 0.35 cut-off of the risk agent
(`max_model_eer` in `src/risk/agent.py`), so **the risk engine does use it**:
L03's minutes without typing may give false alarms. Either collect more L03
mouse data or raise the bar for this model. L02's keyboard model is weak on calibration (0.41)
but much better on the new test day (0.12).

## 5. Thresholds (v11)

All from calibration decisions only (higher score = less like the user),
saved in each `model_card.json` and in the exported API models:

- `t_eer`: FAR = FRR on calibration.
- `t_far5`: at most 5% of impostor calibration decisions accepted.
- `t_strict`: 99th percentile of the user's genuine calibration decisions
  (never below `t_eer`); 2 decisions in a row above it → HIGH (step-up).
- `t_very_high` (new since v9): median impostor calibration decision, never
  below `t_strict`; 3 decisions in a row above it → VERY_HIGH (loss of
  privileges).

| Member | Modality | t_eer | t_strict | t_very_high |
|---|---|---|---|---|
| L01 | keyboard | 0.240 | 0.610 | 0.671 |
| L01 | mouse | 0.382 | 0.531 | 0.657 |
| L02 | keyboard | 0.239 | 0.654 | 0.654 |
| L02 | mouse | 0.454 | 0.590 | 0.818 |
| L03 | keyboard | 0.552 | 0.784 | 0.876 |
| L03 | mouse | 0.418 | 0.514 | 0.548 |

The status chip shows `confidence_genuine` = 1 − decision ("% like you"), so
for L01 keyboard HIGH starts below 39% and VERY_HIGH below 33%.

**Decision rule.** Training and these thresholds use the **mean** of 4
windows; since 7 Dec the live risk agent uses the **median** of the last 4
windows, so that one abrupt window cannot raise the risk alone. The median
of four is the mean of the middle two, so for steady behaviour the two are
close; the replay check (`python -m src.risk.replay --models
data/processed/models/api/v11`) should be run again to confirm how many
impostor and genuine sessions reach HIGH with the median.

## 6. Limitations (v11)

- Three live users; each "unseen impostor" result rests on one person.
- Test periods differ per member (new day for L01 and L02, inside the same
  sessions for L03), so L03's test numbers are more optimistic.
- Mouse is weaker than keyboard and covers only 58% of minutes; L03's mouse
  model is weak but in use (see section 4).
- Binary models need other users' feature windows and must be retrained when
  users join or leave.

---

# Earlier results: training data v9

Final training run on training data v9: live data of three members (L01
Areeba, L02 Aleesha, L03 Azka) from extension 1.6.x, 28 Nov – 2 Dec 2026, and
the UB dataset (unchanged since v6). Replaces the v8 results.

## 1. What was done

| Step | What |
|---|---|
| Data | Export of 2 Dec (5,285 rows). Live windows from 28 Nov on, v2/v3 features required. **Test = every live window from 1 Dec 12:00 (PKT) on**, a new day the models never saw. Earlier sessions: 75% train / 25% calibration each. |
| Models compared | One-class: One-Class SVM, Isolation Forest, Autoencoder (learn only from the user). Two-class (binary): Random Forest, MLP classifier (learn from the user **and** other users). BERT-mini fine-tuned as a text classifier on Colab (section 9). |
| Feature sets | keyboard abs10, all15, abs10_v2, all21; mouse mouse5, mouse15, mouse27, with at least 0, 2 or 3 strokes per window. |
| Decision | Mean score of 4 windows in a row (one minute), also one window (15 s). |
| Selection | Everything is chosen on the **calibration (validation) set**; test is read once. |
| Metrics | EER, AUC, FAR/FRR at the EER threshold, **FRR when FAR is held at 5%** (few false accepts, the team's priority), **train EER** (overfitting check), **test EER on unseen impostors** (binary models only: impostors that were not used as training negatives). |
| Extra | Random 70/15/15 split (as asked by the supervisor), keyboard + mouse fusion, per-session results. |

Commands (repo root):

```
python -m src.data_pipeline.prepare_training_windows --skip-ub \
    --live-file data/raw/zerokey_captured/telemetry_live_2026-12-02_final.csv \
    --live-from 2026-11-28 --live-require-v2 --live-test-from 2026-12-01T12:00
python -m src.training.run_grid --source live --modality keyboard --models ocsvm iforest autoencoder rf mlp
python -m src.training.run_grid --source live --modality mouse --models ocsvm iforest autoencoder rf mlp --min-strokes 0 2 3
python -m src.training.run_grid --source ub --modality keyboard --models ocsvm iforest autoencoder rf mlp --feature-sets all21 abs10_v2
python -m src.training.run_grid --source ub --modality mouse --models ocsvm iforest autoencoder rf mlp --feature-sets mouse27 --min-strokes 2 3
python -m src.training.run_grid --source live --modality keyboard --models ocsvm iforest autoencoder rf mlp --split-mode random
python -m src.training.run_grid --source live --modality mouse --models ocsvm iforest autoencoder rf mlp --min-strokes 3 --split-mode random
python -m src.training.run_grid --source ub --modality keyboard --models ocsvm rf --feature-sets all21 --split-mode random
python -m src.training.fuse_live --keyboard all15 mlp --mouse mouse27 rf 3
python -m src.training.finalize --source live --modality keyboard --feature-set all15 --model mlp --data-version v9 --output-root data/processed/models/final/v9
python -m src.training.finalize --source live --modality mouse --feature-set mouse27 --model rf --min-strokes 3 --data-version v9 --output-root data/processed/models/final/v9
python -m src.training.finalize --source ub --modality keyboard --feature-set all21 --model rf --data-version v9 --output-root data/processed/models/final/v9
python -m src.training.finalize --source ub --modality mouse --feature-set mouse27 --model rf --min-strokes 3 --data-version v9 --output-root data/processed/models/final/v9
python -m src.training.export_for_colab
```

Full grids: `data/processed/models/grid/v9/` (gitignored). Final models:
`data/processed/models/final/v9/`. Earlier UB grid over all feature sets (same
UB data): `data/processed/models/grid/v8/`.

## 2. Data v9

| Source / modality | train | calibration | test |
|---|---|---|---|
| Live keyboard (L01 / L02 / L03) | 570 / 524 / 320 | 187 / 170 / 103 | 265 / 222 / 219 |
| Live mouse (L01 / L02 / L03) | 549 / 595 / 177 | 175 / 193 / 54 | 177 / 201 / 134 |
| UB keyboard (148 users) | 33,809 | 8,277 | 20,506 |
| UB mouse (145 users) | 8,722 | 2,260 | 5,605 |

Live train/calibration: 28 Nov – 1 Dec morning (incl. the laptop-exchange
session of 30 Nov). Live test: 1 Dec 12:00 – 2 Dec 02:05. L01's test sessions
were all on a touchpad; L02 and L03 used mouse and touchpad in their test
sessions.

## 3. Final models (chosen on calibration, 1-minute decisions)

| Source | Modality | Model | Features | Users | Cal EER | **Test EER** | Test EER, unseen impostors | AUC | FAR / FRR at t_eer | FRR at FAR 5% |
|---|---|---|---|---|---|---|---|---|---|---|
| UB | keyboard | Random Forest | all21 | 148 | 0.111 | **0.141** | 0.144 | 0.916 | 0.12 / 0.26 | 0.36 |
| UB | mouse (≥ 3 strokes, 62% of minutes) | Random Forest | mouse27 | 142 | 0.269 | **0.328** | 0.329 | 0.723 | 0.28 / 0.43 | 0.74 |
| Live | keyboard | MLP classifier | all15 | 3 | 0.184 | **0.165** | 0.246 | 0.895 | 0.18 / 0.09 | 0.37 |
| Live | mouse (≥ 3 strokes, 54% of minutes) | Random Forest | mouse27 | 3 | 0.188 | **0.227** | 0.308 | 0.804 | 0.21 / 0.28 | 0.38 |

Best one-class model in the same setting, for comparison:

| Source | Modality | Best one-class (by calibration) | Cal EER | Test EER |
|---|---|---|---|---|
| UB | keyboard | One-Class SVM, all21 | 0.253 | 0.231 |
| UB | mouse | One-Class SVM, mouse27, ≥ 3 strokes | 0.373 | 0.412 |
| Live | keyboard | Isolation Forest, abs10 | 0.243 | 0.257 |
| Live | mouse | One-Class SVM, mouse15, ≥ 3 strokes | 0.302 | 0.352 |

**Main finding: the binary models (Random Forest, MLP) clearly beat the
one-class models**: UB keyboard 0.141 vs 0.231, live keyboard 0.165 vs
0.257, live mouse 0.227 vs 0.352. On UB the gain holds for impostors the model never saw (0.144 with 74
unseen impostors per user), so it is not just remembering the training
impostors. With only three live users the "unseen" number rests on one
person per model, so it is less certain there (0.246 keyboard, 0.308 mouse).

Live keyboard: MLP (calibration 0.184) and Random Forest (0.188) are tied
within noise on calibration; the rule picks MLP. Random Forest did better on
test (0.133 vs 0.165), mainly because MLP is weak for L02 (section 6). Either
is a valid choice; switching needs one `finalize` command.

Trade-off: a binary model needs windows of other users when it is trained.
In an enterprise this is available (other employees' feature windows, no
typed text), but the models have to be retrained when many users join or
leave, and a new kind of attacker is covered only as far as the
unseen-impostor results show.

## 4. Model comparison (time split, 1-minute decisions, sorted by calibration EER)

### UB keyboard (148 users)
| Features | Model | Train EER | Cal EER | Test EER | Unseen | AUC | FRR at FAR 5% |
|---|---|---|---|---|---|---|---|
| all21 | Random Forest | 0.001 | 0.111 | 0.141 | 0.144 | 0.916 | 0.36 |
| abs10_v2 | Random Forest | 0.001 | 0.113 | 0.143 | 0.146 | 0.914 | 0.37 |
| abs10_v2 | MLP classifier | 0.020 | 0.128 | 0.138 | 0.141 | 0.918 | 0.36 |
| all21 | MLP classifier | 0.016 | 0.131 | 0.142 | 0.145 | 0.915 | 0.38 |
| all21 | One-Class SVM | 0.141 | 0.253 | 0.231 | - | 0.829 | 0.47 |
| abs10_v2 | One-Class SVM | 0.141 | 0.253 | 0.228 | - | 0.832 | 0.48 |
| abs10_v2 | Isolation Forest | 0.200 | 0.257 | 0.226 | - | 0.833 | 0.41 |
| all21 | Isolation Forest | 0.209 | 0.274 | 0.236 | - | 0.824 | 0.40 |
| all21 | Autoencoder | 0.207 | 0.324 | 0.275 | - | 0.768 | 0.47 |
| abs10_v2 | Autoencoder | 0.228 | 0.335 | 0.276 | - | 0.767 | 0.47 |

### UB mouse (mouse27)
| Min strokes | Model | Train EER | Cal EER | Test EER | Unseen | AUC | FRR at FAR 5% |
|---|---|---|---|---|---|---|---|
| 3 | Random Forest | 0.000 | 0.269 | 0.328 | 0.329 | 0.723 | 0.74 |
| 2 | Random Forest | 0.000 | 0.281 | 0.322 | 0.323 | 0.726 | 0.73 |
| 2 | MLP classifier | 0.039 | 0.288 | 0.331 | 0.331 | 0.717 | 0.74 |
| 3 | MLP classifier | 0.040 | 0.292 | 0.331 | 0.331 | 0.718 | 0.76 |
| 3 | One-Class SVM | 0.096 | 0.373 | 0.412 | - | 0.622 | 0.84 |
| 3 | Isolation Forest | 0.314 | 0.385 | 0.426 | - | 0.603 | 0.84 |
| 3 | Autoencoder | 0.010 | 0.404 | 0.423 | - | 0.599 | 0.84 |

### Live keyboard (3 users, new-day test)
| Features | Model | Train EER | Cal EER | Test EER | Unseen | AUC | FRR at FAR 5% |
|---|---|---|---|---|---|---|---|
| all15 | MLP classifier | 0.148 | 0.184 | 0.165 | 0.246 | 0.895 | 0.37 |
| all15 | Random Forest | 0.078 | 0.188 | 0.133 | 0.181 | 0.928 | 0.33 |
| all21 | MLP classifier | 0.148 | 0.193 | 0.160 | 0.245 | 0.885 | 0.44 |
| all21 | Random Forest | 0.086 | 0.196 | 0.138 | 0.191 | 0.925 | 0.30 |
| abs10 | MLP classifier | 0.145 | 0.219 | 0.169 | 0.257 | 0.885 | 0.42 |
| abs10 | Isolation Forest | 0.219 | 0.243 | 0.257 | - | 0.804 | 0.63 |
| abs10_v2 | Isolation Forest | 0.233 | 0.260 | 0.216 | - | 0.852 | 0.63 |
| abs10 | One-Class SVM | 0.203 | 0.264 | 0.272 | - | 0.783 | 0.62 |
| abs10_v2 | Autoencoder | 0.262 | 0.295 | 0.332 | - | 0.706 | 0.70 |

### Live mouse (3 users, new-day test)
| Features | Min strokes | Model | Train EER | Cal EER | Test EER | Unseen | AUC | FRR at FAR 5% |
|---|---|---|---|---|---|---|---|---|
| mouse27 | 3 | Random Forest | 0.013 | 0.188 | 0.227 | 0.308 | 0.804 | 0.38 |
| mouse15 | 2 | Random Forest | 0.021 | 0.220 | 0.231 | 0.311 | 0.841 | 0.41 |
| mouse27 | 3 | MLP classifier | 0.169 | 0.224 | 0.189 | 0.180 | 0.870 | 0.41 |
| mouse15 | 3 | One-Class SVM | 0.347 | 0.302 | 0.352 | - | 0.659 | 0.72 |
| mouse15 | 3 | Isolation Forest | 0.422 | 0.351 | 0.379 | - | 0.608 | 0.66 |
| mouse27 | 3 | Autoencoder | 0.193 | 0.361 | 0.383 | - | 0.628 | 0.57 |

Full tables (all feature sets, 15-second decisions as well) are in each
`grid.csv`. One-minute decisions are better than single windows for every
model (about 0.02 to 0.08 lower EER).

**Overfitting check (train vs test EER).** Random Forest reaches almost 0 on
its own training windows but 0.14 (UB) / 0.13–0.23 (live) on test, so it
memorises training windows; it still generalises better than every
one-class model, and its threshold comes from the calibration set, not from
training. MLP and the one-class models have a small train–test gap. As the
supervisor said, the test result is what counts.

## 5. Random split vs time split (supervisor's request)

Random split = every user's windows from all days pooled and shuffled, 70%
train / 15% validation / 15% test.

| Data | Model | Time split test EER (1 min) | Random split test EER (1 min) | Random split, 15 s |
|---|---|---|---|---|
| UB keyboard | Random Forest all21 | 0.141 | 0.081 | 0.160 |
| UB keyboard | One-Class SVM all21 | 0.231 | 0.215 | 0.263 |
| Live keyboard | MLP all15 | 0.165 | 0.150 | 0.208 |
| Live keyboard | Random Forest all15 | 0.133 | 0.123 | 0.190 |
| Live mouse | Random Forest mouse27 ≥ 3 | 0.227 | 0.273 | 0.223 |

On UB, where the test session was recorded weeks later, the random split
looks much better (0.081 vs 0.141) because windows from the same session sit
in both train and test. That is why the time split (new day / later session)
is the main result. On live data the two are close, which shows the live
models are not just remembering a session. (With a random split the 4
windows of a "1-minute" decision are not always next to each other, so the
15-second column is the cleaner random-split number.)

## 6. Per user and per session (live, final models)

| Member | Modality | Train windows | Cal EER | Test EER | AUC |
|---|---|---|---|---|---|
| L01 | keyboard | 570 | 0.212 | 0.086 | 0.977 |
| L01 | mouse | 391 | 0.073 | 0.068 | 0.989 |
| L02 | keyboard | 524 | 0.294 | 0.397 | 0.708 |
| L02 | mouse | 429 | 0.037 | 0.084 | 0.963 |
| L03 | keyboard | 320 | 0.048 | 0.014 | 0.999 |
| L03 | mouse | 48 | 0.453 | 0.529 | 0.461 |

(Mouse train windows are those with at least 3 strokes.) L03's mouse model
has only 48 training windows with 3+ strokes, so it does not work yet; L03's
keyboard model is the best of all. L02's keyboard model is the weak one: it
accepts about half of L03's typing minutes (below), so L02 and L03 type alike
for this model. With Random Forest L02's keyboard test EER is 0.343.

Test sessions: "own accepted" = share of the member's own 1-minute decisions
accepted by their model at `t_eer`; "accepted by others" = share of that
session's decisions accepted by the **other members'** models (lower is
better).

| Member | Modality | Session start (PKT) | Decisions | Own accepted | Accepted by others |
|---|---|---|---|---|---|
| L01 | keyboard | 1 Dec 15:29 | 76 | 0.87 | 0.01 |
| L01 | keyboard | 1 Dec 20:27 | 89 | 0.88 | 0.00 |
| L01 | keyboard | 1 Dec 22:47 | 91 | 0.96 | 0.00 |
| L02 | keyboard | 1 Dec 14:18 | 27 | 0.81 | 0.14 |
| L02 | keyboard | 1 Dec 15:15 | 39 | 1.00 | 0.00 |
| L02 | keyboard | 1 Dec 20:17 | 81 | 0.93 | 0.06 |
| L02 | keyboard | 1 Dec 23:53 | 25 | 0.64 | 0.24 |
| L02 | keyboard | 2 Dec 01:11 | 35 | 0.63 | 0.14 |
| L03 | keyboard | 1 Dec 16:00 | 81 | 0.99 | 0.50 |
| L03 | keyboard | 1 Dec 22:06 | 65 | 1.00 | 0.50 |
| L03 | keyboard | 2 Dec 00:27 | 64 | 0.98 | 0.49 |
| L01 | mouse (touchpad) | 1 Dec 15:29 | 19 | 1.00 | 0.32 |
| L01 | mouse (touchpad) | 1 Dec 20:27 | 44 | 0.98 | 0.38 |
| L01 | mouse (touchpad) | 1 Dec 22:47 | 42 | 1.00 | 0.45 |
| L02 | mouse | 1 Dec 15:15 | 28 | 1.00 | 0.00 |
| L02 | mouse | 1 Dec 20:17 | 48 | 0.83 | 0.09 |
| L02 | mouse | 1 Dec 23:53 | 33 | 0.73 | 0.10 |
| L03 | mouse | 1 Dec 16:00 | 17 | 0.29 | 0.41 |
| L03 | mouse | 1 Dec 22:06 | 13 | 0.23 | 0.34 |
| L03 | mouse | 2 Dec 01:48 | 4 | 0.75 | 0.12 |

Every member's own typing is accepted in every test session (63–100% of
minutes), whatever the pointing device. "Accepted by others" for L03 is 0.50
because L02's model accepts L03 (L01's model does not). L01's touchpad minutes are often accepted by the other members' mouse
models (0.32–0.45), so mouse alone is weak against an impostor on a touchpad;
keyboard covers this.

## 7. Keyboard + mouse fusion (live)

Window scores are turned into z-scores with each user's own calibration
scores and averaged (keyboard weight 0.5 / 0.67 / 0.8, chosen on calibration).

| Mode | Cal EER | Test EER | AUC | FRR at FAR 5% | Test decisions |
|---|---|---|---|---|---|
| keyboard only (MLP all15) | 0.184 | 0.165 | 0.895 | 0.37 | 673 |
| mouse only (RF mouse27, ≥ 3 strokes) | 0.188 | 0.227 | 0.804 | 0.38 | 248 |
| fused | 0.219 | 0.183 | 0.885 | 0.69 | 905 |

Fusion does not beat keyboard-only on calibration, so it is not used.
**Decision rule for the risk engine: use the keyboard model whenever the
minute has typing; use the mouse model only for minutes without typing.**

## 8. Thresholds for the risk engine

Saved per user and modality in each `.joblib` and `model_card.json`, all from
calibration only (higher score = less like the user):

- `t_eer`: FAR = FRR on calibration (balanced).
- `t_far5`: at most 5% of impostor calibration decisions accepted (few false
  accepts). Live keyboard on test: FAR 0.07, FRR 0.37.
- `t_strict`: 99th percentile of the user's genuine calibration scores (strong
  alarm).

Suggested use (team to confirm): score ≤ `t_eer` → low risk (continue);
between `t_eer` and `t_strict` → medium (monitor; two in a row → step-up);
above `t_strict` twice in a row → high (loss of privileges / step-up).

Scoring speed per window on a laptop CPU: MLP under 1 ms, Random Forest about
50–65 ms (300 trees), so per-minute scoring is not a bottleneck.

## 9. BERT (supervisor's request)

`notebooks/bert_finetune.ipynb` fine-tunes BERT per user as a binary
classifier with exactly the same splits, negatives, decisions and metrics as
above. ZeroKey never stores typed text, so each window is written as a
sentence of feature names and values (for example
`dwell time ms mean 145 | pp latency ms mean 211 | ...`). Input:
`data/processed/zerokey_colab_data.zip` (made by
`python -m src.training.export_for_colab`; subject codes only, no Google IDs,
device IDs or IP addresses).

Run of 2 Dec on Colab: no GPU was available, so it ran on CPU with
**BERT-mini** (`google/bert_uncased_L-4_H-256_A-4`, Google's small BERT),
3 epochs, live data only (about 5 minutes per user). Results are in
`data/processed/models/grid/v9/bert/`.

| Modality | Model | Cal EER | Test EER | Unseen | AUC | FRR at FAR 5% |
|---|---|---|---|---|---|---|
| Live keyboard (all15) | BERT-mini | 0.345 | 0.241 | 0.410 | 0.806 | 0.73 |
| Live keyboard (all15) | Random Forest | 0.188 | 0.133 | 0.181 | 0.928 | 0.33 |
| Live keyboard (all15) | MLP classifier | 0.184 | 0.165 | 0.246 | 0.895 | 0.37 |
| Live mouse (mouse27, ≥ 3 strokes) | BERT-mini | 0.401 | 0.369 | 0.439 | 0.680 | 0.92 |
| Live mouse (mouse27, ≥ 3 strokes) | Random Forest | 0.188 | 0.227 | 0.308 | 0.804 | 0.38 |

Per user, BERT-mini keyboard test EER: L01 0.177, L02 0.416, L03 0.129.

BERT-mini is clearly behind Random Forest and MLP on calibration and on
test, and its validation loss went up during training (it did not learn the
numeric patterns well). This is expected: BERT is pre-trained on language,
and here the input is numbers written as text, so its language knowledge
does not help. A full-size BERT on a GPU may do somewhat better, but the gap
to Random Forest is large. The comparison therefore supports keeping the
tree / small neural models.

## 10. Limitations

- Live: 3 users; the test day is new, but "unseen impostor" results rest on
  one person per model.
- L03 has little mouse data with 3+ strokes, so L03's mouse model is not
  usable yet.
- Mouse is weaker than keyboard everywhere (UB 0.33, live 0.23), and a
  touchpad user is harder to tell apart.
- Binary models need other users' feature windows for training and must be
  retrained when users join or leave.
- UB mouse is limited by the dataset (little pointer movement per window).
