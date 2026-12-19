// Engineering subject catalogue: departments, specializations (sub-departments) and subjects.
// Inserted by migration 2026-11-28-01 into the existing departments / new subject tables:
// only MISSING entries are added (departments are matched by code or name, subjects by
// department + name), nothing existing is changed. After that, Management maintains the
// catalogue in the app (Management → Subjects & faculty); editing this file does not change
// an existing database.
//
// `specializations` maps a specialization name to the subjects that belong to it; subjects
// not listed under any specialization are department core subjects.

export const SUBJECT_CATALOGUE = [
  {
    code: 'CSE', name: 'Computer Science and Engineering',
    subjects: [
      'Programming for Problem Solving', 'Python Programming', 'Java Programming', 'Data Structures', 'Design and Analysis of Algorithms',
      'Database Management Systems', 'Operating Systems', 'Computer Networks', 'Software Engineering', 'Web Technologies',
      'Object-Oriented Programming', 'Computer Organization and Architecture', 'Theory of Computation', 'Compiler Design', 'Distributed Systems',
      'Cloud Computing', 'Information Security', 'Cryptography', 'Mobile Application Development', 'Full Stack Development',
      'Data Mining', 'Big Data Analytics', 'Artificial Intelligence', 'Machine Learning', 'Deep Learning',
      'Natural Language Processing', 'Computer Vision', 'Internet of Things', 'Blockchain Technology', 'Human Computer Interaction',
      'Computer Graphics', 'Parallel Computing', 'Information Retrieval', 'Data Warehousing', 'Software Testing',
      'DevOps', 'Advanced Algorithms', 'Cybersecurity Fundamentals', 'Embedded Systems', 'Advanced Database Systems',
    ],
    specializations: {
      'Software Engineering and Development': ['Software Engineering', 'Web Technologies', 'Mobile Application Development', 'Full Stack Development', 'Software Testing', 'DevOps', 'Human Computer Interaction'],
      'Systems and Networks': ['Operating Systems', 'Computer Networks', 'Distributed Systems', 'Cloud Computing', 'Parallel Computing', 'Internet of Things', 'Embedded Systems', 'Computer Organization and Architecture'],
      'Data Science and Artificial Intelligence': ['Data Mining', 'Big Data Analytics', 'Artificial Intelligence', 'Machine Learning', 'Deep Learning', 'Natural Language Processing', 'Computer Vision', 'Information Retrieval', 'Data Warehousing', 'Advanced Database Systems'],
      'Security': ['Information Security', 'Cryptography', 'Blockchain Technology', 'Cybersecurity Fundamentals'],
      'Theory and Algorithms': ['Data Structures', 'Design and Analysis of Algorithms', 'Theory of Computation', 'Compiler Design', 'Advanced Algorithms', 'Computer Graphics'],
    },
  },
  {
    code: 'ECE', name: 'Electronics and Communication Engineering',
    subjects: [
      'Electronic Devices and Circuits', 'Analog Electronics', 'Digital Electronics', 'Network Analysis', 'Signals and Systems',
      'Analog Communication', 'Digital Communication', 'Electromagnetic Fields and Waves', 'Control Systems', 'Microprocessors and Microcontrollers',
      'Digital Signal Processing', 'VLSI Design', 'CMOS VLSI Design', 'Embedded Systems', 'Antenna and Wave Propagation',
      'Microwave Engineering', 'Optical Communication', 'Wireless Communication', 'Satellite Communication', 'Computer Networks',
      'Communication Systems', 'Linear Integrated Circuits', 'Electronic Measurements', 'FPGA Design', 'Verilog HDL',
      'System-on-Chip Design', 'RF Engineering', 'Radar Systems', 'Mobile Communication', 'IoT Systems',
      'Semiconductor Devices', 'Digital System Design', 'Image Processing', 'Biomedical Electronics', 'Advanced Communication Systems',
    ],
    specializations: {
      'Communication Engineering': ['Analog Communication', 'Digital Communication', 'Optical Communication', 'Wireless Communication', 'Satellite Communication', 'Communication Systems', 'Mobile Communication', 'Advanced Communication Systems', 'Computer Networks'],
      'VLSI and Embedded Systems': ['VLSI Design', 'CMOS VLSI Design', 'Embedded Systems', 'FPGA Design', 'Verilog HDL', 'System-on-Chip Design', 'Digital System Design', 'Semiconductor Devices', 'Microprocessors and Microcontrollers', 'IoT Systems'],
      'RF and Microwave': ['Electromagnetic Fields and Waves', 'Antenna and Wave Propagation', 'Microwave Engineering', 'RF Engineering', 'Radar Systems'],
      'Signal Processing': ['Signals and Systems', 'Digital Signal Processing', 'Image Processing', 'Biomedical Electronics'],
    },
  },
  {
    code: 'EEE', name: 'Electrical and Electronics Engineering',
    subjects: [
      'Electrical Circuit Analysis', 'Electrical Machines', 'DC Machines', 'AC Machines', 'Transformers',
      'Power Systems', 'Power System Protection', 'Power Electronics', 'Electrical Measurements', 'Control Systems',
      'Electrical Drives', 'Switchgear and Protection', 'Power System Analysis', 'High Voltage Engineering', 'Renewable Energy Systems',
      'Solar Energy Systems', 'Wind Energy Systems', 'Smart Grid Technology', 'Electrical Distribution Systems', 'Electrical Transmission Systems',
      'Microprocessors', 'Microcontrollers', 'Digital Electronics', 'Analog Electronics', 'Industrial Automation',
      'PLC and SCADA', 'Electric Vehicles', 'Battery Management Systems', 'Energy Management', 'Flexible AC Transmission Systems',
      'Power Quality', 'Embedded Systems', 'Electrical Machine Design', 'Advanced Power Electronics', 'Energy Conservation',
    ],
    specializations: {
      'Power Systems': ['Power Systems', 'Power System Protection', 'Switchgear and Protection', 'Power System Analysis', 'High Voltage Engineering', 'Electrical Distribution Systems', 'Electrical Transmission Systems', 'Flexible AC Transmission Systems', 'Power Quality', 'Smart Grid Technology'],
      'Electrical Machines and Drives': ['Electrical Machines', 'DC Machines', 'AC Machines', 'Transformers', 'Electrical Drives', 'Electrical Machine Design'],
      'Power Electronics and Electric Vehicles': ['Power Electronics', 'Advanced Power Electronics', 'Electric Vehicles', 'Battery Management Systems'],
      'Renewable Energy': ['Renewable Energy Systems', 'Solar Energy Systems', 'Wind Energy Systems', 'Energy Management', 'Energy Conservation'],
      'Control and Automation': ['Control Systems', 'Industrial Automation', 'PLC and SCADA', 'Microprocessors', 'Microcontrollers', 'Embedded Systems'],
    },
  },
  {
    code: 'CIVIL', name: 'Civil Engineering',
    subjects: [
      'Engineering Mechanics', 'Strength of Materials', 'Building Materials', 'Building Planning and Drawing', 'Surveying',
      'Engineering Geology', 'Fluid Mechanics', 'Hydraulics', 'Structural Analysis', 'Design of Concrete Structures',
      'Design of Steel Structures', 'Geotechnical Engineering', 'Soil Mechanics', 'Foundation Engineering', 'Transportation Engineering',
      'Highway Engineering', 'Railway Engineering', 'Environmental Engineering', 'Water Supply Engineering', 'Wastewater Engineering',
      'Irrigation Engineering', 'Hydrology', 'Construction Management', 'Estimation and Costing', 'Quantity Surveying',
      'Concrete Technology', 'Earthquake Engineering', 'Disaster Management', 'Remote Sensing and GIS', 'Advanced Structural Engineering',
      'Prestressed Concrete', 'Bridge Engineering', 'Urban Planning', 'Solid Waste Management', 'Sustainable Construction',
    ],
    specializations: {
      'Structural Engineering': ['Structural Analysis', 'Design of Concrete Structures', 'Design of Steel Structures', 'Earthquake Engineering', 'Advanced Structural Engineering', 'Prestressed Concrete', 'Bridge Engineering', 'Concrete Technology'],
      'Geotechnical Engineering': ['Geotechnical Engineering', 'Soil Mechanics', 'Foundation Engineering', 'Engineering Geology'],
      'Transportation Engineering': ['Transportation Engineering', 'Highway Engineering', 'Railway Engineering', 'Urban Planning'],
      'Environmental and Water Resources': ['Environmental Engineering', 'Water Supply Engineering', 'Wastewater Engineering', 'Irrigation Engineering', 'Hydrology', 'Hydraulics', 'Fluid Mechanics', 'Solid Waste Management'],
      'Construction Management': ['Construction Management', 'Estimation and Costing', 'Quantity Surveying', 'Sustainable Construction', 'Disaster Management'],
    },
  },
  {
    code: 'MECH', name: 'Mechanical Engineering',
    subjects: [
      'Engineering Mechanics', 'Engineering Drawing', 'Engineering Materials', 'Thermodynamics', 'Applied Thermodynamics',
      'Fluid Mechanics', 'Heat Transfer', 'Manufacturing Processes', 'Production Technology', 'Machine Drawing',
      'Theory of Machines', 'Machine Design', 'Strength of Materials', 'Engineering Metallurgy', 'Internal Combustion Engines',
      'Refrigeration and Air Conditioning', 'Industrial Engineering', 'Operations Research', 'Automobile Engineering', 'CAD and CAM',
      'CNC Technology', 'Robotics', 'Mechatronics', 'Finite Element Analysis', 'Computational Fluid Dynamics',
      'Additive Manufacturing', 'Advanced Manufacturing', 'Power Plant Engineering', 'Renewable Energy Engineering', 'Maintenance Engineering',
      'Vibrations', 'Dynamics of Machinery', 'Manufacturing Automation', 'Industrial Automation', 'Product Design',
    ],
    specializations: {
      'Thermal Engineering': ['Thermodynamics', 'Applied Thermodynamics', 'Heat Transfer', 'Internal Combustion Engines', 'Refrigeration and Air Conditioning', 'Power Plant Engineering', 'Renewable Energy Engineering', 'Computational Fluid Dynamics', 'Fluid Mechanics'],
      'Design Engineering': ['Machine Design', 'Machine Drawing', 'Theory of Machines', 'Dynamics of Machinery', 'Vibrations', 'Finite Element Analysis', 'Product Design', 'CAD and CAM'],
      'Manufacturing and Production': ['Manufacturing Processes', 'Production Technology', 'CNC Technology', 'Additive Manufacturing', 'Advanced Manufacturing', 'Manufacturing Automation', 'Engineering Metallurgy', 'Engineering Materials'],
      'Industrial Engineering': ['Industrial Engineering', 'Operations Research', 'Maintenance Engineering', 'Industrial Automation'],
      'Robotics and Mechatronics': ['Robotics', 'Mechatronics'],
    },
  },
  {
    code: 'AIML', name: 'Artificial Intelligence and Machine Learning',
    subjects: [
      'Artificial Intelligence', 'Machine Learning', 'Deep Learning', 'Neural Networks', 'Natural Language Processing',
      'Computer Vision', 'Reinforcement Learning', 'Statistical Learning', 'Pattern Recognition', 'Knowledge Representation',
      'Expert Systems', 'Intelligent Agents', 'Generative AI', 'Large Language Models', 'Explainable AI',
      'Applied Machine Learning', 'Predictive Analytics', 'Robotics and AI', 'Speech Processing', 'AI Ethics',
    ],
    specializations: {
      'Machine Learning': ['Machine Learning', 'Statistical Learning', 'Pattern Recognition', 'Applied Machine Learning', 'Predictive Analytics', 'Reinforcement Learning'],
      'Deep Learning and Generative AI': ['Deep Learning', 'Neural Networks', 'Generative AI', 'Large Language Models', 'Explainable AI'],
      'Perception and Language': ['Natural Language Processing', 'Computer Vision', 'Speech Processing'],
      'Knowledge-Based Systems': ['Artificial Intelligence', 'Knowledge Representation', 'Expert Systems', 'Intelligent Agents', 'Robotics and AI', 'AI Ethics'],
    },
  },
  {
    code: 'CYS', name: 'Cyber Security',
    subjects: [
      'Cybersecurity Fundamentals', 'Network Security', 'Information Security', 'Cryptography', 'Ethical Hacking',
      'Penetration Testing', 'Digital Forensics', 'Web Application Security', 'Cloud Security', 'Malware Analysis',
      'Security Operations', 'Incident Response', 'Vulnerability Assessment', 'Security Auditing', 'Identity and Access Management',
      'Application Security', 'Database Security', 'Wireless Network Security', 'Secure Software Development', 'Cyber Laws and Digital Privacy',
    ],
    specializations: {
      'Offensive Security': ['Ethical Hacking', 'Penetration Testing', 'Vulnerability Assessment', 'Malware Analysis'],
      'Defensive Security and Operations': ['Security Operations', 'Incident Response', 'Digital Forensics', 'Security Auditing', 'Network Security', 'Wireless Network Security'],
      'Application and Cloud Security': ['Web Application Security', 'Application Security', 'Cloud Security', 'Database Security', 'Secure Software Development', 'Identity and Access Management'],
      'Security Foundations and Governance': ['Cybersecurity Fundamentals', 'Information Security', 'Cryptography', 'Cyber Laws and Digital Privacy'],
    },
  },
  {
    code: 'DSDA', name: 'Data Science and Data Analytics',
    subjects: [
      'Data Science Fundamentals', 'Data Analytics', 'Statistical Methods', 'Probability and Statistics', 'Data Mining',
      'Big Data Analytics', 'Data Visualization', 'Data Warehousing', 'Business Intelligence', 'Predictive Analytics',
      'Exploratory Data Analysis', 'Python for Data Science', 'R Programming', 'SQL for Analytics', 'Advanced SQL',
      'Hadoop', 'Apache Spark', 'Data Engineering', 'Database Management', 'Applied Statistics',
    ],
    specializations: {
      'Data Analytics and Business Intelligence': ['Data Analytics', 'Data Visualization', 'Business Intelligence', 'Exploratory Data Analysis', 'SQL for Analytics', 'Advanced SQL'],
      'Statistics and Modelling': ['Statistical Methods', 'Probability and Statistics', 'Applied Statistics', 'Predictive Analytics', 'Data Mining', 'R Programming'],
      'Big Data Engineering': ['Big Data Analytics', 'Hadoop', 'Apache Spark', 'Data Engineering', 'Data Warehousing', 'Database Management'],
    },
  },
  {
    code: 'IT', name: 'Information Technology',
    subjects: [
      'Programming in C', 'Object-Oriented Programming with C++', 'Data Structures', 'Database Management Systems', 'Operating Systems',
      'Computer Networks', 'Web Programming', 'Software Engineering', 'Information Security', 'Cloud Computing',
      'Enterprise Application Development', 'Network Administration', 'Linux System Administration', 'IT Infrastructure Management', 'Data Communication',
      'E-Commerce Technologies', 'Mobile Computing', 'Software Project Management', 'Information Systems Analysis and Design', 'Service-Oriented Architecture',
      'Virtualization Technologies', 'Machine Learning', 'Big Data Technologies', 'Internet of Things', 'User Interface Design',
    ],
    specializations: {
      'Software and Web Development': ['Web Programming', 'Software Engineering', 'Enterprise Application Development', 'E-Commerce Technologies', 'Service-Oriented Architecture', 'User Interface Design', 'Software Project Management'],
      'Networks and Infrastructure': ['Computer Networks', 'Network Administration', 'Linux System Administration', 'IT Infrastructure Management', 'Data Communication', 'Virtualization Technologies', 'Cloud Computing', 'Mobile Computing'],
      'Data and Intelligent Systems': ['Database Management Systems', 'Machine Learning', 'Big Data Technologies', 'Internet of Things', 'Information Systems Analysis and Design'],
    },
  },
  {
    code: 'EIE', name: 'Electronics and Instrumentation Engineering',
    subjects: [
      'Electronic Circuits', 'Transducers and Sensors', 'Electronic Instrumentation', 'Industrial Instrumentation', 'Process Control',
      'Control Systems', 'Analytical Instrumentation', 'Biomedical Instrumentation', 'Digital Electronics', 'Microprocessors and Microcontrollers',
      'Virtual Instrumentation', 'PLC and Distributed Control Systems', 'Measurement Systems', 'Signal Conditioning Circuits', 'Digital Signal Processing',
      'Embedded Systems', 'Instrumentation System Design', 'Fiber Optic and Laser Instrumentation', 'Smart Sensors', 'Industrial Data Communication',
    ],
    specializations: {
      'Process Control and Automation': ['Process Control', 'Control Systems', 'PLC and Distributed Control Systems', 'Industrial Data Communication', 'Industrial Instrumentation'],
      'Sensors and Measurement': ['Transducers and Sensors', 'Measurement Systems', 'Signal Conditioning Circuits', 'Smart Sensors', 'Electronic Instrumentation', 'Fiber Optic and Laser Instrumentation'],
      'Biomedical and Analytical Instrumentation': ['Biomedical Instrumentation', 'Analytical Instrumentation'],
    },
  },
  {
    code: 'AUTO', name: 'Automobile Engineering',
    subjects: [
      'Automotive Engines', 'Automotive Chassis', 'Automotive Transmission', 'Vehicle Dynamics', 'Automotive Electrical and Electronics',
      'Vehicle Body Engineering', 'Automotive Fuels and Combustion', 'Engine Emission and Control', 'Two and Three Wheeler Technology', 'Automotive Safety',
      'Hybrid and Electric Vehicles', 'Vehicle Maintenance', 'Automotive Aerodynamics', 'Automotive Materials', 'Off-Road Vehicles',
      'Vehicle Design and Data Characteristics', 'Automotive Embedded Systems', 'Autonomous Vehicles', 'Tyre Technology', 'Automotive Manufacturing',
    ],
    specializations: {
      'Powertrain Engineering': ['Automotive Engines', 'Automotive Transmission', 'Automotive Fuels and Combustion', 'Engine Emission and Control'],
      'Vehicle Design and Dynamics': ['Automotive Chassis', 'Vehicle Dynamics', 'Vehicle Body Engineering', 'Automotive Aerodynamics', 'Vehicle Design and Data Characteristics', 'Tyre Technology', 'Automotive Safety'],
      'Electric and Autonomous Vehicles': ['Hybrid and Electric Vehicles', 'Automotive Electrical and Electronics', 'Automotive Embedded Systems', 'Autonomous Vehicles'],
    },
  },
  {
    code: 'MCT', name: 'Mechatronics Engineering',
    subjects: [
      'Sensors and Actuators', 'Fluid Power Systems', 'Microcontroller-Based System Design', 'Industrial Robotics', 'Machine Vision',
      'Modelling and Simulation of Mechatronic Systems', 'Control Engineering', 'Electrical Drives and Control', 'PLC Programming', 'Embedded Control Systems',
      'Motion Control', 'Design of Mechatronic Systems', 'Automation in Manufacturing', 'Hydraulics and Pneumatics', 'Robot Kinematics and Dynamics',
      'Smart Manufacturing', 'Digital Twin Technology', 'Mechatronics in Medical Devices', 'Unmanned Aerial Vehicles', 'Kinematics of Machinery',
    ],
    specializations: {
      'Robotics': ['Industrial Robotics', 'Robot Kinematics and Dynamics', 'Machine Vision', 'Unmanned Aerial Vehicles', 'Motion Control'],
      'Industrial Automation': ['PLC Programming', 'Automation in Manufacturing', 'Fluid Power Systems', 'Hydraulics and Pneumatics', 'Smart Manufacturing', 'Digital Twin Technology'],
      'Embedded and Control Systems': ['Microcontroller-Based System Design', 'Embedded Control Systems', 'Control Engineering', 'Electrical Drives and Control', 'Sensors and Actuators'],
    },
  },
  {
    code: 'BT', name: 'Biotechnology',
    subjects: [
      'Cell Biology', 'Biochemistry', 'Microbiology', 'Molecular Biology', 'Genetic Engineering',
      'Immunology', 'Bioprocess Engineering', 'Enzyme Technology', 'Bioinformatics', 'Plant Biotechnology',
      'Animal Biotechnology', 'Fermentation Technology', 'Downstream Processing', 'Genomics and Proteomics', 'Biostatistics',
      'Environmental Biotechnology', 'Pharmaceutical Biotechnology', 'Tissue Engineering', 'Bioethics and Intellectual Property Rights', 'Nanobiotechnology',
    ],
    specializations: {
      'Bioprocess Technology': ['Bioprocess Engineering', 'Enzyme Technology', 'Fermentation Technology', 'Downstream Processing'],
      'Molecular and Genetic Engineering': ['Molecular Biology', 'Genetic Engineering', 'Genomics and Proteomics', 'Immunology'],
      'Computational Biology': ['Bioinformatics', 'Biostatistics'],
      'Applied Biotechnology': ['Plant Biotechnology', 'Animal Biotechnology', 'Environmental Biotechnology', 'Pharmaceutical Biotechnology', 'Tissue Engineering', 'Nanobiotechnology'],
    },
  },
  {
    code: 'CHEM', name: 'Chemical Engineering',
    subjects: [
      'Chemical Process Calculations', 'Chemical Engineering Thermodynamics', 'Fluid Flow Operations', 'Heat Transfer Operations', 'Mass Transfer Operations',
      'Mechanical Operations', 'Chemical Reaction Engineering', 'Process Dynamics and Control', 'Process Equipment Design', 'Transport Phenomena',
      'Petroleum Refining Technology', 'Polymer Technology', 'Petrochemical Technology', 'Process Safety and Hazard Management', 'Chemical Plant Design and Economics',
      'Industrial Pollution Control', 'Catalysis', 'Process Modelling and Simulation', 'Separation Processes', 'Chemical Technology',
    ],
    specializations: {
      'Process Engineering': ['Chemical Process Calculations', 'Process Dynamics and Control', 'Process Equipment Design', 'Process Modelling and Simulation', 'Chemical Plant Design and Economics'],
      'Unit Operations': ['Fluid Flow Operations', 'Heat Transfer Operations', 'Mass Transfer Operations', 'Mechanical Operations', 'Separation Processes', 'Transport Phenomena'],
      'Petroleum and Polymer Technology': ['Petroleum Refining Technology', 'Petrochemical Technology', 'Polymer Technology', 'Catalysis'],
      'Safety and Environment': ['Process Safety and Hazard Management', 'Industrial Pollution Control'],
    },
  },
  {
    code: 'AGRI', name: 'Agricultural Engineering',
    subjects: [
      'Soil and Water Conservation Engineering', 'Irrigation and Drainage Engineering', 'Farm Machinery and Equipment', 'Farm Power and Tractors', 'Post-Harvest Engineering',
      'Food Process Engineering', 'Agricultural Structures', 'Groundwater Hydrology', 'Watershed Management', 'Precision Agriculture',
      'Renewable Energy in Agriculture', 'Agricultural Process Engineering', 'Dairy and Food Engineering', 'Remote Sensing in Agriculture', 'Greenhouse Technology',
      'Agricultural Waste Management', 'Crop Production Technology', 'Micro-Irrigation Systems', 'Agricultural Instrumentation', 'Storage of Agricultural Produce',
    ],
    specializations: {
      'Soil and Water Engineering': ['Soil and Water Conservation Engineering', 'Irrigation and Drainage Engineering', 'Groundwater Hydrology', 'Watershed Management', 'Micro-Irrigation Systems'],
      'Farm Machinery and Power': ['Farm Machinery and Equipment', 'Farm Power and Tractors', 'Precision Agriculture', 'Agricultural Instrumentation', 'Renewable Energy in Agriculture'],
      'Processing and Food Engineering': ['Post-Harvest Engineering', 'Food Process Engineering', 'Agricultural Process Engineering', 'Dairy and Food Engineering', 'Storage of Agricultural Produce'],
    },
  },
];

// Normalised key for duplicate checks: case, spacing and punctuation variants of the same
// subject name ("Data structures", "Data  Structures", "Data-Structures") are one subject.
export const nameKey = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
