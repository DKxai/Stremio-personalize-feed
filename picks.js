const films=[
 ['1375666','Inception',2010,'Inception • Kẻ đánh cắp giấc mơ','oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg'],
 ['0816692','Interstellar',2014,'Hố đen tử thần','gEU2QniE6E77NI6lCU6MxlNBvIx.jpg'],
 ['6751668','Parasite',2019,'Ký sinh trùng','7IiTTgloJzvGI1TAYymCfbfl3vT.jpg'],
 ['15398776','Oppenheimer',2023,'','8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg'],
 ['9362722','Spider-Man: Across the Spider-Verse',2023,'Người nhện','8Vt6mWEReuy4Of61Lnj5Xj704m8.jpg'],
 ['1856101','Blade Runner 2049',2017,'Tội phạm nhân bản','gajva2L0rPYkEWjzgFlBXCAVBE5.jpg'],
 ['1745960','Top Gun: Maverick',2022,'Phi công siêu đẳng','62HCnUTziyWcpDaBO2i1DX17ljH.jpg'],
 ['15239678','Dune: Part Two',2024,'Hành tinh cát 2','1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg'],
 ['5311514','Your Name.',2016,'Tên cậu là gì Kimi no Na wa','q719jXXEzOoYaps6babgKnONONX.jpg'],
 ['0245429','Spirited Away',2001,'Vùng đất linh hồn','39wmItIWsg5sZMyRUHLkWBcuVCM.jpg'],
 ['8579674','1917',2019],['1392190','Mad Max: Fury Road',2015],['0468569','The Dark Knight',2008,'Kỵ sĩ bóng đêm'],
 ['4016934','The Handmaiden',2016,'Người hầu gái'],['5700672','Train to Busan',2016,'Chuyến tàu sinh tử'],
 ['1431045','Deadpool',2016],['2382320','No Time to Die',2021],['0110912','Pulp Fiction',1994],
 ['2278388','The Grand Budapest Hotel',2014],['4154796','Avengers: Endgame',2019],['0133093','The Matrix',1999,'Ma trận'],
 ['1160419','Dune',2021,'Hành tinh cát'],['3783958','La La Land',2016],['0338564','Infernal Affairs',2002,'Vô gian đạo']
];
const shows=[
 ['10919420','Squid Game',2021,'Trò chơi con mực'],['10795658','Alice in Borderland',2020,'Thế giới không lối thoát'],
 ['13433812','Pachinko',2022],['4574334','Stranger Things',2016,'Cậu bé mất tích'],['0903747','Breaking Bad',2008],
 ['11198330','House of the Dragon',2022,'Gia tộc rồng'],['0944947','Game of Thrones',2011,'Trò chơi vương quyền'],
 ['1475582','Sherlock',2010],['0388629','One Piece',1999,'Đảo hải tặc'],['2560140','Attack on Titan',2013,'Đại chiến Titan'],
 ['9335498','Demon Slayer',2019,'Thanh gươm diệt quỷ'],['0386676','The Office',2005],
 ['11280740','Severance',2022],['0436992','Doctor Who',2005],['14452776','The Bear',2022],['3032476','Better Call Saul',2015],
 ['21344706','The Glory',2022,'Vinh quang trong thù hận']
];
const asia=new Set('6751668 5311514 0245429 4016934 5700672 0338564 10919420 10795658 13433812 0388629 2560140 9335498 21344706'.split(' '));
const map=type=>([id,name,year,alias,art])=>({id:'tt'+id,name,year,type,alias,art,asia:asia.has(id)});
export const picks=[...films.map(map('movie')),...shows.map(map('series'))];
