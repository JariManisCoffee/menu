-- Jari Manis — Menu seed (dari "MENU BARU JARI MANIS (2).pdf")
-- Aman dijalankan berulang: tidak menggandakan produk dengan nama yang sama di kategori yang sama.
-- Item Hot/Ice dengan dua harga (Rp20k/25k) dipecah menjadi dua produk (Hot) dan (Ice) agar harga tampil akurat.

insert into public.categories (name, sort_order, is_active)
values ('Add-on', 10, true)
on conflict (name) do nothing;

insert into public.products (category_id, name, description, price, sort_order, is_available, is_published)
select c.id, v.name, v.description, v.price, v.sort_order, true, true
from (values
  -- ===== Coffee =====
  ('Coffee', 10,  'Americano (Hot)',            20000, 'Rich espresso with hot water for a smooth, bold cup.'),
  ('Coffee', 20,  'Americano (Ice)',            25000, 'Rich espresso poured over ice for a refreshing, bold cup.'),
  ('Coffee', 30,  'Cappuccino (Hot)',           25000, 'Espresso topped with steamed milk and a thick layer of milk foam.'),
  ('Coffee', 40,  'Cappuccino (Ice)',           30000, 'Chilled espresso, milk and ice topped with milk foam.'),
  ('Coffee', 50,  'Macchiato (Hot)',            30000, 'Espresso with a touch of steamed milk and milk foam.'),
  ('Coffee', 60,  'Macchiato (Ice)',            35000, 'Chilled espresso and milk served over ice.'),
  ('Coffee', 70,  'Espresso',                   15000, 'A concentrated shot of rich, aromatic espresso.'),
  ('Coffee', 80,  'Flat White (Hot)',           25000, 'Espresso with silky steamed milk and a thin layer of foam.'),
  ('Coffee', 90,  'Flat White (Ice)',           30000, 'Chilled espresso with milk served over ice.'),
  ('Coffee', 100, 'Latte (Hot)',                25000, 'Smooth espresso with steamed milk and a light layer of foam.'),
  ('Coffee', 110, 'Latte (Ice)',                30000, 'Smooth espresso with cold milk served over ice.'),
  ('Coffee', 120, 'Coconut Latte',              40000, 'Espresso with creamy coconut milk.'),
  ('Coffee', 130, 'Brown Sugar Latte',          30000, 'Espresso with milk and sweet brown sugar.'),
  ('Coffee', 140, 'Caramel Latte',              30000, 'Espresso with milk and rich caramel sauce.'),

  -- ===== Non Coffee =====
  ('Non Coffee', 150, 'Matcha Latte (Hot)',      30000, 'Premium matcha whisked with steamed milk.'),
  ('Non Coffee', 160, 'Matcha Latte (Ice)',      35000, 'Premium matcha with cold milk served over ice.'),
  ('Non Coffee', 170, 'Brown Sugar Milk',        15000, 'Fresh milk with sweet brown sugar.'),
  ('Non Coffee', 180, 'Chocolate Milk',          20000, 'Rich chocolate blended with fresh milk.'),
  ('Non Coffee', 190, 'Korean Strawberry Milk',  20000, 'Sweet strawberry milk with a Korean-style twist.'),
  ('Non Coffee', 200, 'Lemon Tea',               15000, 'Freshly brewed tea with a hint of lemon.'),
  ('Non Coffee', 210, 'Black Tea',               10000, 'Classic brewed black tea.'),
  ('Non Coffee', 220, 'Herbal Tea',              20000, 'Soothing herbal tea brewed to order.'),
  ('Non Coffee', 230, 'Es Jeruk',                15000, 'Freshly squeezed orange juice served over ice.'),
  ('Non Coffee', 240, 'Seasonal Juice',          20000, 'Fresh juice made from seasonal fruits.'),
  ('Non Coffee', 250, 'Seasonal Smoothies',      20000, 'Seasonal fruits blended into a refreshing smoothie.'),
  ('Non Coffee', 260, 'Air Mineral',             8000,  'A bottle of refreshing mineral water.'),
  ('Non Coffee', 270, 'Vanilla',                 15000, 'Sweet and creamy vanilla milk.'),
  ('Non Coffee', 280, 'Chocolatte',              15000, 'Rich chocolate drink blended with milk.'),

  -- ===== Appetizer =====
  ('Appetizer', 290, 'French Fries',         20000, 'Crispy golden fries served hot'),
  ('Appetizer', 300, 'Onion Ring',           25000, 'Crispy golden onion ring served hot'),
  ('Appetizer', 310, 'Spring Rolls Chicken', 25000, 'Crispy spring rolls filled with savory chicken and vege'),
  ('Appetizer', 320, 'Ring Calamari',        40000, 'Crispy golden-fried squid rings served with a dipping sauce'),
  ('Appetizer', 330, 'Jari Manis Snack',     35000, 'Moza Stick, French Fries, and Onion Ring'),

  -- ===== Asian Dishes =====
  ('Asian Dishes', 340, 'Thai Red Chicken Curry', 35000, 'Chicken cooked in a rich, aromatic Thai red curry sauce with coconut milk'),
  ('Asian Dishes', 350, 'Asian Tom Yum Goong',    35000, 'Spicy and sour Thai shrimp soup with aromatic herbs and fresh lime'),
  ('Asian Dishes', 360, 'Sweet Sour Chicken',     25000, 'Crispy chicken tossed in a tangy sweet and sour sauce with rice and vegetables'),

  -- ===== Local Food =====
  ('Local Food', 370, 'Ayam Geprek',           25000, 'Rice with crispy smashed chicken with spicy Indonesian chili sauce'),
  ('Local Food', 380, 'Ayam Kecap',            25000, 'Rice with chicken cooked in a sweet and savory Indonesian soy sauce'),
  ('Local Food', 390, 'Ayam Bakar',            25000, 'Rice with grilled chicken marinated in flavorful Indonesian spices'),
  ('Local Food', 400, 'Ayam Bakar Chili',      25000, 'Rice with grilled chicken served in spicy Indonesian sauce'),
  ('Local Food', 410, 'Capcay Vegetables',     25000, 'Stir-fried mixed vegetables cooked in a savory sauce'),
  ('Local Food', 420, 'Capcay Chicken',        30000, 'Stir-fried mixed vegetables with chicken in a savory sauce'),
  ('Local Food', 430, 'Capcay Seafood',        35000, 'Stir-fried mixed vegetables with seafood in a savory sauce'),
  ('Local Food', 440, 'Gado-Gado',             30000, 'Fresh vegetables, tofu, tempeh, egg and Indonesian rich peanut sauce'),
  ('Local Food', 450, 'Shrimp Rica-Rica',      40000, 'Juicy shrimp cooked in a spicy Indonesian chili sauce with aromatic herbs'),
  ('Local Food', 460, 'Chicken Rica-Rica',     30000, 'Chicken cooked in a spicy Indonesian chili sauce with aromatic herbs'),
  ('Local Food', 470, 'Vegetables Curry',      30000, 'Mixed vegetables cooked in a creamy and flavorful curry sauce'),
  ('Local Food', 480, 'Chicken Curry',         35000, 'Tender chicken cooked in a rich and flavorful curry sauce'),
  ('Local Food', 490, 'Seafood Curry',         40000, 'Fresh seafood cooked in a rich and flavorful curry sauce'),
  ('Local Food', 500, 'Nasi Goreng Vege',      15000, 'Indonesian fried rice cooked with fresh vegetables and savory seasonings'),
  ('Local Food', 510, 'Nasi Goreng Chicken',   20000, 'Indonesian fried rice with egg, chicken and savory seasonings'),
  ('Local Food', 520, 'Nasi Goreng Seafood',   30000, 'Indonesian fried rice cooked with fresh seafood and savory seasonings'),
  ('Local Food', 530, 'Nasi Goreng Special',   35000, 'Indonesian fried rice with egg, chicken, vegetables, and savory seasonings'),
  ('Local Food', 540, 'Mie Goreng Vege',       15000, 'Indonesian fried noodles cooked with fresh vegetables and savory seasonings'),
  ('Local Food', 550, 'Mie Goreng Chicken',    20000, 'Indonesian fried noodles with egg, chicken and savory seasonings'),
  ('Local Food', 560, 'Mie Goreng Seafood',    30000, 'Indonesian fried noodles with fresh seafood and savory seasonings'),
  ('Local Food', 570, 'Mie Goreng Special',    35000, 'Indonesian fried noodles with egg, chicken, vegetables, and savory seasonings'),
  ('Local Food', 580, 'Kwetiau Goreng Vege',   15000, 'Stir fried flat rice noodles cooked with fresh vegetables and savory seasonings'),
  ('Local Food', 590, 'Kwetiau Goreng Chicken',20000, 'Stir fried flat rice noodles with egg, chicken and savory seasonings'),
  ('Local Food', 600, 'Kwetiau Goreng Seafood',30000, 'Stir fried flat rice noodles with fresh seafood and savory seasonings'),
  ('Local Food', 610, 'Kwetiau Goreng Special',35000, 'Stir fried flat rice noodles with egg, chicken, vegetables, and seasonings'),

  -- ===== Special Pasta =====
  ('Special Pasta', 620, 'Vegan Olio Pasta',           40000, 'Pasta tossed with garlic, olive oil, and fresh vegetables'),
  ('Special Pasta', 630, 'Creamy Mushroom Pasta',      40000, 'Pasta tossed in a rich, creamy mushroom sauce'),
  ('Special Pasta', 640, 'Spaghetti Seafood Jari Manis', 45000, 'Spaghetti with fresh seafood, garlic, and a rich, savory special sauce'),

  -- ===== Chicken & Fish Specials =====
  ('Chicken & Fish Specials', 650, 'Chicken Katsu',      35000, 'Crispy chicken katsu served with sauce, vege, fries/potato wedges/mashed'),
  ('Chicken & Fish Specials', 660, 'Chicken Parmigiana', 35000, 'Crispy chicken with tomato concasse, mozzarella cheese, fries, and salad'),
  ('Chicken & Fish Specials', 670, 'Chicken Cordon Blue',45000, 'Chicken stuffed with melted cheese, sauce, vege, fries/potato wedges/mashed'),
  ('Chicken & Fish Specials', 680, 'Chicken Steak',      40000, 'Grilled chicken served with sauce, vege, and fries/potato wedges/mashed'),
  ('Chicken & Fish Specials', 690, 'Fish Steak',         45000, 'Tender fish fillet served with sauce, vege, and fries/potato wedges/mashed'),

  -- ===== Dessert =====
  ('Dessert', 700, 'Fruit Platter', 40000, 'An assortment of fresh, seasonal fruits, beautifully sliced and served'),

  -- ===== Add-on =====
  ('Add-on', 710, 'Steamed Rice',        5000,  'Fluffy steamed rice, perfect to accompany any dish'),
  ('Add-on', 720, 'Sautéed Vegetables',  25000, 'Fresh vegetables sautéed to bring out their natural flavors'),
  ('Add-on', 730, 'Oat Milk',            10000, 'Extra oat milk add-on for any coffee or drink'),
  ('Add-on', 740, 'Coconut Milk',        5000,  'Extra coconut milk add-on for any coffee or drink')
) as v(category_name, sort_order, name, price, description)
join public.categories c on c.name = v.category_name
where not exists (
  select 1 from public.products p
  where p.category_id = c.id and p.name = v.name
);
