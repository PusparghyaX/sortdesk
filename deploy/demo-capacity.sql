-- Where each truck goes and how many parcels it holds, for a demo database copied before
-- kpi.truck had them (dbt/models/truck.sql). Without them the app runs but never calls a
-- truck full. The copy leaves the reference tables out, so their values are written here; both are
-- fixed per destination in the simulator (sim/sortdesk_sim/reference.py). Safe to run again.
begin;

alter table kpi.truck add column if not exists hub_id integer, add column if not exists capacity integer;

update kpi.truck t
set hub_id = v.hub_id, capacity = v.capacity
from (values
    (1, 'Bangkok North', 4000),
    (2, 'Bangkok East', 4000),
    (3, 'Bangkok South', 4000),
    (4, 'Bangkok West', 3500),
    (5, 'Bangkok Central', 3500),
    (6, 'Bangkok Thonburi', 3500),
    (7, 'Nonthaburi', 2800),
    (8, 'Pathum Thani', 2600),
    (9, 'Samut Prakan', 2800),
    (10, 'Samut Sakhon', 1600),
    (11, 'Nakhon Pathom', 1600),
    (12, 'Ayutthaya', 2000),
    (13, 'Ang Thong', 1500),
    (14, 'Lopburi', 1600),
    (15, 'Saraburi', 1600),
    (16, 'Sing Buri', 1500),
    (17, 'Chai Nat', 1500),
    (18, 'Suphan Buri', 1600),
    (19, 'Kanchanaburi', 1600),
    (20, 'Ratchaburi', 1600),
    (21, 'Phetchaburi', 1500),
    (22, 'Prachuap Khiri Khan', 1500),
    (23, 'Nakhon Nayok', 1500),
    (24, 'Chonburi', 6000),
    (25, 'Rayong', 3200),
    (26, 'Chanthaburi', 1600),
    (27, 'Trat', 1500),
    (28, 'Chachoengsao', 2000),
    (29, 'Prachinburi', 1500),
    (30, 'Sa Kaeo', 1500),
    (31, 'Chiang Mai', 5000),
    (32, 'Chiang Rai', 2400),
    (33, 'Lampang', 1500),
    (34, 'Lamphun', 1500),
    (35, 'Phitsanulok', 2000),
    (36, 'Nakhon Sawan', 2000),
    (37, 'Phetchabun', 1500),
    (38, 'Sukhothai', 1500),
    (39, 'Uttaradit', 1500),
    (40, 'Kamphaeng Phet', 1500),
    (41, 'Khon Kaen', 4000),
    (42, 'Nakhon Ratchasima', 5000),
    (43, 'Udon Thani', 3200),
    (44, 'Ubon Ratchathani', 3000),
    (45, 'Buriram', 2000),
    (46, 'Surin', 1800),
    (47, 'Sisaket', 1800),
    (48, 'Roi Et', 1600),
    (49, 'Maha Sarakham', 1500),
    (50, 'Sakon Nakhon', 1500),
    (51, 'Nong Khai', 1500),
    (52, 'Chaiyaphum', 1500),
    (53, 'Surat Thani', 2400),
    (54, 'Nakhon Si Thammarat', 2400),
    (55, 'Songkhla', 3600),
    (56, 'Phuket', 2400),
    (57, 'Krabi', 1500),
    (58, 'Trang', 1500),
    (59, 'Chumphon', 1500),
    (60, 'Pattani', 1500)
) as v (hub_id, hub_en, capacity)
where t.hub_en = v.hub_en;

do $$
begin
    if exists (select 1 from kpi.truck where hub_id is null or capacity is null) then
        raise exception 'a truck goes to a destination this file does not know, nothing was changed';
    end if;
end
$$;

commit;
